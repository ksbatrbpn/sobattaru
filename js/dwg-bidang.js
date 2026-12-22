/*
 * SOBAT TARU — Gambar Ukur DWG/DXF.
 * Untuk bidang baru yang baru berupa gambar ukur CAD (belum ada di KKP, belum ber-NIB) sehingga
 * tidak ada di SHP sedesa yang diunduh dari KKP.
 * Alur: unggah DWG/DXF (kotak unggah biasa, seret ke layar, atau dari dialog Peta Telaah) →
 * berkas dibaca di Web Worker (js/dwg-worker.js, LibreDWG WebAssembly) → garis batas bidang
 * dibentuk menjadi poligon (garis LINE/polyline yang saling bersambung, polyline tertutup, HATCH) →
 * koordinat TM-3/UTM dikonversi ke geografis → bidang tampil di peta, bertumpuk dengan SHP sedesa,
 * bisa dicari (label/nama/NIB dari teks di dalam bidang) dan dipilih → Analisis atau Peta Telaah.
 * Label teks DWG tersembunyi secara bawaan dan bisa dimunculkan dari panel.
 * API: window.sobatDwg (dipakai js/peta-telaah.js).
 */
(function(){
  'use strict';
  if(!window.L||!window.map)return;

  function $(id){return document.getElementById(id);}
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function ux(){return window.sobatUx||{};}
  function toast(t,ms){var u=ux();if(u.showToast)u.showToast(t,ms);}
  function isPhone(){var u=ux();return u.isPhone?u.isPhone():window.matchMedia('(max-width:760px)').matches;}
  function num(v,d){return Number(v||0).toLocaleString('id-ID',{maximumFractionDigits:d||0});}
  function coordTools(){return window.sobatCoordTools||null;}
  var MAX_FILE=60*1024*1024,MAX_SEGMENTS=80000;
  var COLOR='#0a84ff',SEL='#e6007e';
  var CRS_OPTS=[['auto','Deteksi otomatis'],['tm3-501','TM-3 Zona 50.1'],['tm3-502','TM-3 Zona 50.2'],['utm50s','UTM Zona 50S (WGS 84)'],['geo','Geografis (bujur, lintang)']];

  /* ---------- Pembentukan bidang dari garis (planar) ---------- */
  // Titik ujung garis yang berjarak < toleransi dianggap satu titik (gambar CAD sering tidak tepat bertemu).
  function snapper(tol){
    var grid=new Map(),pts=[];
    function key(i,j){return i+':'+j;}
    return {get:function(p){
      var i=Math.floor(p[0]/tol),j=Math.floor(p[1]/tol);
      for(var a=-1;a<=1;a++)for(var b=-1;b<=1;b++){var list=grid.get(key(i+a,j+b));if(list)for(var k=0;k<list.length;k++){var q=pts[list[k]];if(Math.abs(q[0]-p[0])<=tol&&Math.abs(q[1]-p[1])<=tol)return list[k];}}
      var id=pts.length;pts.push([p[0],p[1]]);var kk=key(i,j);if(!grid.has(kk))grid.set(kk,[]);grid.get(kk).push(id);return id;
    },pts:pts};
  }
  function segInter(p,p2,q,q2){
    var r0=p2[0]-p[0],r1=p2[1]-p[1],s0=q2[0]-q[0],s1=q2[1]-q[1],d=r0*s1-r1*s0,w0=q[0]-p[0],w1=q[1]-p[1];
    var rr=r0*r0+r1*r1,ss=s0*s0+s1*s1;if(!rr||!ss)return null;
    if(Math.abs(d)<1e-12*Math.sqrt(rr*ss)){
      // Sejajar: bila segaris dan bertampalan, ujung masing-masing menjadi titik potong.
      if(Math.abs(w0*r1-w1*r0)>1e-9*Math.sqrt(rr)*Math.max(1,Math.sqrt(w0*w0+w1*w1)))return null;
      var out=[];
      [[q,0],[q2,0]].forEach(function(x){var t=((x[0][0]-p[0])*r0+(x[0][1]-p[1])*r1)/rr;if(t>1e-9&&t<1-1e-9)out.push({s:0,t:t,pt:x[0]});});
      [[p,1],[p2,1]].forEach(function(x){var t=((x[0][0]-q[0])*s0+(x[0][1]-q[1])*s1)/ss;if(t>1e-9&&t<1-1e-9)out.push({s:1,t:t,pt:x[0]});});
      return out.length?out:null;
    }
    var t=(w0*s1-w1*s0)/d,u=(w0*r1-w1*r0)/d,e=1e-9;
    if(t<-e||t>1+e||u<-e||u>1+e)return null;
    var pt=[p[0]+t*r0,p[1]+t*r1],res=[];
    if(t>e&&t<1-e)res.push({s:0,t:t,pt:pt});
    if(u>e&&u<1-e)res.push({s:1,t:u,pt:pt});
    return res.length?res:null;
  }
  function ringArea(r){var a=0;for(var i=0,n=r.length;i<n;i++){var p=r[i],q=r[(i+1)%n];a+=p[0]*q[1]-q[0]*p[1];}return a/2;}
  function polygonize(paths,tol){
    var segs=[];
    paths.forEach(function(pts){for(var i=0;i<pts.length-1;i++){var a=pts[i],b=pts[i+1];if(a[0]!==b[0]||a[1]!==b[1])segs.push([a,b]);}});
    if(segs.length>MAX_SEGMENTS)throw new Error('Garis batas terlalu banyak ('+num(segs.length)+' ruas). Pilih layer batas bidang yang lebih sedikit.');
    // Pemotongan garis di setiap perpotongan (sapuan berdasarkan X).
    var cuts=segs.map(function(){return [];}),order=segs.map(function(s,i){return i;});
    var bx=segs.map(function(s){return [Math.min(s[0][0],s[1][0]),Math.min(s[0][1],s[1][1]),Math.max(s[0][0],s[1][0]),Math.max(s[0][1],s[1][1])];});
    order.sort(function(a,b){return bx[a][0]-bx[b][0];});
    for(var oi=0;oi<order.length;oi++){
      var i=order[oi],A=bx[i];
      for(var oj=oi+1;oj<order.length;oj++){
        var j=order[oj],B=bx[j];if(B[0]>A[2]+tol)break;
        if(B[1]>A[3]+tol||B[3]<A[1]-tol)continue;
        var hit=segInter(segs[i][0],segs[i][1],segs[j][0],segs[j][1]);
        if(hit)hit.forEach(function(h){(h.s===0?cuts[i]:cuts[j]).push([h.t,h.pt]);});
      }
    }
    var S=snapper(tol),edges=new Map();
    segs.forEach(function(s,i){
      var c=cuts[i].sort(function(a,b){return a[0]-b[0];}),ids=[S.get(s[0])];
      c.forEach(function(x){ids.push(S.get(x[1]));});ids.push(S.get(s[1]));
      for(var k=0;k<ids.length-1;k++){var u=ids[k],v=ids[k+1];if(u===v)continue;var key=u<v?u+'-'+v:v+'-'+u;if(!edges.has(key))edges.set(key,[u,v]);}
    });
    var P=S.pts,adj=new Map();
    function link(u,v){if(!adj.has(u))adj.set(u,new Set());adj.get(u).add(v);}
    edges.forEach(function(e){link(e[0],e[1]);link(e[1],e[0]);});
    // Garis menggantung (tidak membentuk bidang) dibuang.
    var stack=[];adj.forEach(function(s,v){if(s.size<2)stack.push(v);});
    while(stack.length){var v=stack.pop(),s=adj.get(v);if(!s)continue;if(s.size>=2)continue;s.forEach(function(w){var t=adj.get(w);if(t){t.delete(v);if(t.size<2)stack.push(w);}});adj.delete(v);}
    // Urutkan tetangga berdasarkan sudut, lalu telusuri setiap sisi berarah (wajah di sebelah kiri).
    var sorted=new Map();
    adj.forEach(function(s,v){var p=P[v];sorted.set(v,Array.from(s).sort(function(a,b){return Math.atan2(P[a][1]-p[1],P[a][0]-p[0])-Math.atan2(P[b][1]-p[1],P[b][0]-p[0]);}));});
    var used=new Set(),faces=[],outers=[];
    sorted.forEach(function(nb,u){
      nb.forEach(function(v0){
        if(used.has(u+'>'+v0))return;
        var ring=[],a=u,b=v0,guard=0;
        while(!used.has(a+'>'+b)&&guard++<200000){
          used.add(a+'>'+b);ring.push(a);
          var list=sorted.get(b),k=list.indexOf(a),next=list[(k-1+list.length)%list.length];
          a=b;b=next;
        }
        if(a!==u||b!==v0||ring.length<3)return;
        var pts=ring.map(function(id){return P[id];}),ar=ringArea(pts);
        if(ar>0)faces.push({pts:pts,area:ar,ids:ring,holes:[]});
        else if(ar<0)outers.push({pts:pts,area:-ar,ids:ring});
      });
    });
    // Gugus garis yang terpisah di dalam bidang lain (mis. bidang di tengah bidang) menjadi lubang bidang luarnya.
    faces.forEach(function(f){f.box=bboxOf(f.pts);});
    outers.forEach(function(o){
      var own=new Set(o.ids),pt=o.pts[0],best=null;
      faces.forEach(function(f){
        if(f.area<=o.area||pt[0]<f.box[0]||pt[0]>f.box[2]||pt[1]<f.box[1]||pt[1]>f.box[3])return;
        if(f.ids.some(function(id){return own.has(id);}))return;
        if(inRing(pt,f.pts)&&(!best||f.area<best.area))best=f;
      });
      if(best){best.holes.push(o.pts);best.area-=o.area;}
    });
    return faces;
  }

  /* ---------- Status ---------- */
  var st={raw:null,fileName:'',crs:'auto',crsUsed:'',crsLabel:'',boundary:null,labelLayer:'',features:[],byId:{},selected:null,
    layer:null,lines:null,labels:null,labelMode:'none',showLines:true,shown:true,panelOpen:false,query:'',warn:[],busy:false,outside:0};
  var pane=map.getPane('sobatDwg')||map.createPane('sobatDwg');pane.style.zIndex=430;
  var renderer=L.canvas({pane:'sobatDwg',padding:.3});

  function layerNames(kind){var L0=st.raw?st.raw.layers:{};return Object.keys(L0).filter(function(n){return L0[n][kind]>0;}).sort(function(a,b){return a.localeCompare(b,'id',{numeric:true});});}
  var SKIP_RE=/kop|frame|border|grid|legend|judul|title|teks|text|dim|ukuran|defpoint|viewport|kotak|arah|utara|skala|hatch/i;
  var BOUND_RE=/^0?20100$|bidang|persil|batas.?bid|kapling|kavling|parcel|lot/i;
  function defaultBoundary(){
    var all=layerNames('rings').concat(layerNames('lines')).filter(function(v,i,a){return a.indexOf(v)===i;});
    var named=all.filter(function(n){return BOUND_RE.test(n);});
    if(named.length)return named;
    var rest=all.filter(function(n){return !SKIP_RE.test(n);});
    return rest.length?rest:all;
  }
  function projectFn(){
    var T=coordTools();if(!T)throw new Error('Modul koordinat belum termuat. Muat ulang halaman.');
    var sample=null,R=st.raw;
    (R.rings[0]&&(sample=R.rings[0].pts[0]))||(R.lines[0]&&(sample=R.lines[0].pts[0]))||(R.texts[0]&&(sample=[R.texts[0].x,R.texts[0].y]));
    if(!sample)throw new Error('Gambar tidak memuat garis atau teks yang dapat dibaca.');
    var crs=st.crs==='auto'?T.detectCrs([sample]):st.crs;
    if(!crs)throw new Error('Koordinat gambar (X='+Math.round(sample[0])+', Y='+Math.round(sample[1])+') bukan TM-3, UTM, atau geografis. Gambar perlu memakai koordinat TM-3 agar dapat ditumpangkan pada peta.');
    var info=T.toLonLat([sample],crs);
    st.crsUsed=crs==='geo-swap'?'geo':crs;st.crsLabel=info.label;
    var geo=/^geo/.test(crs);
    return {geo:geo,fn:function(pts){return T.toLonLat(pts,crs).coords;}};
  }
  function inRing(pt,ring){var x=pt[0],y=pt[1],inside=false;for(var i=0,j=ring.length-1;i<ring.length;j=i++){var a=ring[i],b=ring[j];if(((a[1]>y)!==(b[1]>y))&&(x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]))inside=!inside;}return inside;}
  function bboxOf(pts){var b=[Infinity,Infinity,-Infinity,-Infinity];pts.forEach(function(p){if(p[0]<b[0])b[0]=p[0];if(p[1]<b[1])b[1]=p[1];if(p[0]>b[2])b[2]=p[0];if(p[1]>b[3])b[3]=p[1];});return b;}
  // Layer teks yang paling cocok jadi label bidang: paling banyak bidang yang punya tepat satu teks unik.
  function pickLabelLayer(faces){
    var score={};
    layerNames('texts').forEach(function(n){
      var seen=new Set(),one=0;
      faces.forEach(function(f){var t=f.texts.filter(function(x){return x.layer===n;});if(t.length===1&&!seen.has(t[0].text)){seen.add(t[0].text);one++;}});
      score[n]=one+(/nub|nib|nomor|no\b|label|080201/i.test(n)?.5:0);
    });
    var best='',bs=0;Object.keys(score).forEach(function(n){if(score[n]>bs){bs=score[n];best=n;}});
    return best;
  }
  function pathsFor(layers){
    var on=new Set(layers),paths=[],R=st.raw;
    R.rings.forEach(function(r){if(on.has(r.layer))paths.push(r.pts.concat([r.pts[0]]));});
    R.lines.forEach(function(l){if(on.has(l.layer))paths.push(l.pts);});
    return paths;
  }
  function facesFor(layers,tol,unit){
    var faces=polygonize(pathsFor(layers),tol);
    // Wajah yang sangat kecil (sisa garis) atau sangat besar (batas desa/kertas) dilewati.
    faces=faces.filter(function(f){var a=f.area*unit;return a>=1&&a<=5e6;});
    faces.forEach(function(f){f.box=bboxOf(f.pts);f.texts=[];});
    st.raw.texts.forEach(function(t){
      var best=null;
      faces.forEach(function(f){var b=f.box;if(t.x<b[0]||t.x>b[2]||t.y<b[1]||t.y>b[3])return;if(inRing([t.x,t.y],f.pts)&&(!best||f.area<best.area))best=f;});
      if(best)best.texts.push(t);
    });
    return faces;
  }
  function labelScore(faces){var n=pickLabelLayer(faces);return {layer:n,score:n?labelScoreOf(faces,n):faces.length/1000};}
  function labelScoreOf(faces,n){var seen=new Set(),one=0;faces.forEach(function(f){var t=f.texts.filter(function(x){return x.layer===n;});if(t.length===1&&!seen.has(t[0].text)){seen.add(t[0].text);one++;}});return one;}
  // Layer batas otomatis: mulai dari layer bernama bidang/020100, lalu tambahkan layer garis lain
  // (mis. batas jalan/saluran) bila menambah jumlah bidang yang berlabel unik.
  function autoBoundary(tol,unit){
    var set=defaultBoundary(),all=layerNames('rings').concat(layerNames('lines')).filter(function(v,i,a){return a.indexOf(v)===i&&!SKIP_RE.test(v);});
    var faces=facesFor(set,tol,unit),cur=labelScore(faces),label=cur.layer;
    if(!label)return {layers:set,faces:faces};
    var cand=all.filter(function(n){return set.indexOf(n)<0;}).slice(0,12),best=labelScoreOf(faces,label);
    cand.forEach(function(n){
      try{var trial=set.concat([n]),f2=facesFor(trial,tol,unit),sc=labelScoreOf(f2,label);if(sc>best){best=sc;set=trial;faces=f2;}}catch(_e){}
    });
    return {layers:set,faces:faces};
  }
  function build(){
    var R=st.raw;st.warn=[];
    var proj=projectFn(),tol=proj.geo?1e-7:0.005,unit=proj.geo?Math.pow(111320,2):1,faces;
    if(!st.boundary){var ab=autoBoundary(tol,unit);st.boundary=ab.layers;faces=ab.faces;}
    else faces=facesFor(st.boundary,tol,unit);
    var on=new Set(st.boundary);
    if(!st.labelLayer||(st.labelLayer!=='-'&&!R.layers[st.labelLayer]))st.labelLayer=pickLabelLayer(faces);
    var T=coordTools(),box=T&&T.ksbBox,outside=0;
    st.features=faces.map(function(f,i){
      var ring=proj.fn(f.pts);ring.push(ring[0]);
      var holes=(f.holes||[]).map(function(h){var r=proj.fn(h.slice().reverse());r.push(r[0]);return r;});
      var lab=f.texts.filter(function(t){return t.layer===st.labelLayer;}).map(function(t){return t.text;});
      // Teks label lebih dulu, lalu teks lain (nama, NIB, nomor) tanpa duplikasi.
      var others=f.texts.filter(function(t){return t.layer!==st.labelLayer;}).map(function(t){return t.text;});
      var label=lab[0]||others[0]||'';
      var c=ring[0];if(box&&!(c[0]>=box[0]&&c[0]<=box[2]&&c[1]>=box[1]&&c[1]<=box[3]))outside++;
      var area=proj.geo?0:f.area;
      return {type:'Feature',properties:{__SOBAT_DWG:true,__DWG_ID:i+1,__DWG_LABEL:label||('Bidang '+(i+1)),__DWG_TEXTS:lab.concat(others).filter(function(v,k,a){return a.indexOf(v)===k;}),__DWG_AREA:area,
        NAMA:'Bidang DWG '+(label||(i+1)),SUMBER:'Gambar ukur DWG',NAMA_FILE:st.fileName},geometry:{type:'Polygon',coordinates:[ring].concat(holes)}};
    });
    st.features.forEach(function(f){var p=f.properties;if(!p.__DWG_AREA){try{p.__DWG_AREA=ux().areaOf?ux().areaOf(f):turf.area(f);}catch(_e){p.__DWG_AREA=0;}}p.__SEARCH=[p.__DWG_LABEL].concat(p.__DWG_TEXTS).join(' ').toLowerCase();});
    // Bidang berlabel lebih dulu (urut nomor/label), bidang tanpa teks (jalan, sisa garis) di akhir daftar.
    var coll=new Intl.Collator('id',{numeric:true});
    st.features.sort(function(a,b){var la=a.properties.__DWG_TEXTS.length?0:1,lb=b.properties.__DWG_TEXTS.length?0:1;return la-lb||coll.compare(a.properties.__DWG_LABEL,b.properties.__DWG_LABEL);});
    st.byId={};st.features.forEach(function(f){st.byId[f.properties.__DWG_ID]=f;});
    st.outside=outside;
    if(outside)st.warn.push(outside===st.features.length?'Gambar berada di luar wilayah Kabupaten Sumbawa Barat; layer tata ruang SOBAT TARU tidak akan beririsan.':outside+' bidang berada di luar wilayah Kabupaten Sumbawa Barat.');
    if(!st.features.length)st.warn.push('Tidak ada bidang tertutup yang terbentuk dari layer batas terpilih. Periksa pilihan layer batas bidang di pengaturan.');
    if(R.blocks&&!R.rings.length&&!R.lines.length)st.warn.push('Garis gambar berada di dalam blok (INSERT). Pecah blok (EXPLODE) di CAD lalu simpan ulang.');
    // Garis gambar lain (bukan batas bidang) sebagai latar konteks.
    var other=[];
    R.rings.forEach(function(r){if(!on.has(r.layer))other.push(r.pts.concat([r.pts[0]]));});
    R.lines.forEach(function(l){if(!on.has(l.layer))other.push(l.pts);});
    st.context=other.slice(0,20000).map(function(p){return proj.fn(p);});
    st.textPts=R.texts.slice(0,20000).map(function(t){var c=proj.fn([[t.x,t.y]])[0];return {text:t.text,layer:t.layer,ll:[c[1],c[0]]};});
    st.selected=null;
  }

  /* ---------- Peta ---------- */
  function styleFor(f){var sel=f===st.selected;return {renderer:renderer,color:sel?SEL:COLOR,weight:sel?3.2:1.6,opacity:1,fillColor:sel?SEL:COLOR,fillOpacity:sel?.28:.06};}
  function draw(){
    clearMap();
    if(!st.features.length&&!(st.context||[]).length)return;
    if(st.context&&st.context.length)st.lines=L.polyline(st.context.map(function(r){return r.map(function(c){return [c[1],c[0]];});}),{renderer:renderer,interactive:false,color:'#5b6670',weight:1,opacity:.75,dashArray:'3 3'});
    st.layer=L.geoJSON(st.features,{interactive:false,style:styleFor});
    st.labels=L.layerGroup();
    applyVisibility();
  }
  function clearMap(){['layer','lines','labels'].forEach(function(k){if(st[k]&&map.hasLayer(st[k]))map.removeLayer(st[k]);st[k]=null;});}
  function applyVisibility(){
    if(!st.layer)return;
    var show=st.shown;
    [[st.layer,show],[st.lines,show&&st.showLines],[st.labels,show&&st.labelMode!=='none']].forEach(function(x){if(!x[0])return;if(x[1]&&!map.hasLayer(x[0]))x[0].addTo(map);else if(!x[1]&&map.hasLayer(x[0]))map.removeLayer(x[0]);});
    renderLabels();syncToggle();
  }
  function restyle(){if(st.layer)st.layer.setStyle(styleFor);}
  // Label teks DWG: tersembunyi secara bawaan; bila dimunculkan hanya tampil pada zoom dekat agar peta tidak penuh.
  function renderLabels(){
    var g=st.labels;if(!g)return;g.clearLayers();
    if(!st.shown||st.labelMode==='none'||!map.hasLayer(g))return;
    if(map.getZoom()<(st.labelMode==='all'?19:17.5)){return;}
    var b=map.getBounds().pad(.1),n=0,items=[],boxes=[];
    if(st.labelMode==='bidang')st.features.forEach(function(f){var p=lp(f);if(b.contains(p))items.push({t:f.properties.__DWG_LABEL,ll:p,main:true});});
    else (st.textPts||[]).forEach(function(t){if(b.contains(t.ll))items.push({t:t.text,ll:t.ll,main:t.layer===st.labelLayer});});
    // Label yang saling bertumpuk di layar dilewati (label bidang terpilih dan label utama didahulukan).
    items.sort(function(a,c){return (c.main?1:0)-(a.main?1:0);});
    items=items.filter(function(i){var q=map.latLngToContainerPoint(i.ll),w=String(i.t).length*(i.main?6.4:5.6)/2+2,h=7,bx=[q.x-w,q.y-h,q.x+w,q.y+h];if(boxes.some(function(o){return !(bx[0]>o[2]||bx[2]<o[0]||bx[1]>o[3]||bx[3]<o[1]);}))return false;boxes.push(bx);return true;});
    items.slice(0,700).forEach(function(i){n++;L.marker(i.ll,{interactive:false,keyboard:false,pane:'sobatDwg',icon:L.divIcon({className:'dwg-lbl'+(i.main?' main':''),html:'<span>'+esc(i.t)+'</span>',iconSize:[0,0],iconAnchor:[0,0]})}).addTo(g);});
  }
  function lp(f){if(!f.__lp){var c;try{c=turf.pointOnFeature(f).geometry.coordinates;}catch(_e){c=f.geometry.coordinates[0][0];}f.__lp=L.latLng(c[1],c[0]);}return f.__lp;}
  map.on('zoomend moveend',function(){if(st.labels&&st.labelMode!=='none')renderLabels();});
  function hitTest(latlng){
    if(!st.shown||!st.layer||!st.features.length)return null;
    var p=[latlng.lng,latlng.lat],best=null;
    st.features.forEach(function(f){var r=f.geometry.coordinates[0];if(!f.__box)f.__box=bboxOf(r);var b=f.__box;if(p[0]<b[0]||p[0]>b[2]||p[1]<b[1]||p[1]>b[3])return;if(inRing(p,r)&&!f.geometry.coordinates.slice(1).some(function(h){return inRing(p,h);})&&(!best||f.properties.__DWG_AREA<best.properties.__DWG_AREA))best=f;});
    return best;
  }
  // Klik bidang DWG di peta: dipilih, lebih diutamakan daripada bidang SHP dan layer tematik di bawahnya.
  // Ditangkap di fase capture lalu dihentikan, karena layer lain menangani klik sebelum sampai ke peta.
  function measuring(){var m=window.measureControl;return !!(m&&m._locked)||document.body.classList.contains('mc-open');}
  map.getContainer().addEventListener('click',function(ev){
    if(!st.shown||!st.features.length||measuring())return;
    if(map.dragging&&map.dragging.moved&&map.dragging.moved())return;
    var t=ev.target;if(t&&t.closest&&t.closest('.leaflet-control,.leaflet-popup,.leaflet-marker-icon'))return;
    var ll;try{ll=map.mouseEventToLatLng(ev);}catch(_e){return;}
    var f=hitTest(ll);if(!f)return;
    ev.stopPropagation();
    select(f,{zoom:false,popup:ll});
  },true);
  // Paskan ke bidang di area peta yang tidak tertutup panel DWG (kiri di desktop, bawah di HP).
  function fit(geo,maxZoom){
    try{
      var b=L.geoJSON(geo).getBounds();if(!b.isValid())return;
      var tl=[40,80],br=[40,40],r=panel.classList.contains('open')?panel.getBoundingClientRect():null;
      if(r&&r.width){if(isPhone())br[1]=Math.max(40,window.innerHeight-r.top+20);else tl[0]=r.right+30;}
      map.fitBounds(b,{paddingTopLeft:tl,paddingBottomRight:br,maxZoom:maxZoom||20,animate:true,duration:.35});
    }catch(_e){}
  }

  /* ---------- Panel ---------- */
  var css=document.createElement('style');
  css.textContent=
    '.dwg-panel{position:fixed;left:12px;top:calc(var(--st-header-h,56px) + var(--st-gap,12px));bottom:16px;z-index:10031;display:none;flex-direction:column;width:350px;overflow:hidden;border-radius:var(--st-radius,14px);background:var(--st-glass-strong,#fff);box-shadow:var(--st-shadow,0 14px 38px rgba(0,0,0,.25));color:#193f38;font-family:inherit}.dwg-panel.open{display:flex}'+
    '.dwg-head{display:flex;align-items:flex-start;gap:10px;padding:12px 14px 10px;border-bottom:1px solid #e1ebe8}.dwg-head i.ic{display:grid;place-items:center;flex:0 0 34px;height:34px;border-radius:10px;background:#e6f1ff;color:#0a64c8;font-size:16px}.dwg-head h2{margin:0;font-size:15px;color:#0b4f44}.dwg-head p{margin:2px 0 0;font-size:11px;color:#5b6e69;word-break:break-all}.dwg-x{margin-left:auto;flex:0 0 30px;height:30px;border:0;border-radius:50%;background:#eef4f2;color:#0b4f44;font-size:18px;cursor:pointer}'+
    '.dwg-body{flex:1 1 auto;overflow:auto;padding:10px 12px 12px;min-height:0}'+
    '.dwg-drop{display:flex;flex-direction:column;align-items:center;gap:6px;padding:18px 12px;border:1.5px dashed #9cc3ee;border-radius:12px;background:#f4f9ff;color:#0a4f99;text-align:center;cursor:pointer;font-size:12px}.dwg-drop i{font-size:22px}.dwg-drop b{font-size:13px}'+
    '.dwg-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:0 0 8px}.dwg-sum div{padding:7px 6px;border-radius:9px;background:#f3f9f7;text-align:center}.dwg-sum b{display:block;font-size:15px;color:#0b4f44}.dwg-sum span{font-size:10px;color:#5b6e69}'+
    '.dwg-row{display:flex;gap:6px;align-items:center;margin:0 0 8px}.dwg-row label{font-size:11px;font-weight:700;color:#41544f}.dwg-row select{flex:1;min-width:0;padding:6px 7px;border:1px solid #c9d8d4;border-radius:8px;background:#fff;font:inherit;font-size:12px}'+
    '.dwg-search{position:relative;margin:0 0 8px}.dwg-search input{box-sizing:border-box;width:100%;padding:9px 10px 9px 32px;border:1px solid #c9d8d4;border-radius:10px;font:inherit;font-size:13px}.dwg-search i{position:absolute;left:11px;top:50%;transform:translateY(-50%);color:#7a8c87}'+
    '.dwg-seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;margin:0 0 8px;border:1px solid #c9dad5;border-radius:9px;overflow:hidden}.dwg-seg button{padding:6px 4px;border:0;background:#fff;color:#0b4f44;font-size:11px;font-weight:800;cursor:pointer}.dwg-seg button.on{background:#0b4f44;color:#fff}'+
    '.dwg-cap{margin:2px 0 5px;font-size:10.5px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#5b6e69}'+
    '.dwg-switch{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 6px;font-size:12px;font-weight:700;color:#30413d;cursor:pointer}'+
    '.dwg-set{margin:0 0 8px;border:1px solid #dbe7e3;border-radius:10px;background:#fbfdfc}.dwg-set summary{padding:8px 10px;font-size:12px;font-weight:800;color:#0b5e4f;cursor:pointer}.dwg-set>div{padding:0 10px 10px}'+
    '.dwg-chips{display:flex;flex-wrap:wrap;gap:5px;margin:0 0 8px}.dwg-chip{display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border:1px solid #c9dad5;border-radius:999px;background:#fff;font-size:11px;cursor:pointer}.dwg-chip input{margin:0}.dwg-chip small{color:#7a8c87}'+
    '.dwg-note{margin:0 0 8px;font-size:11px;line-height:1.4;color:#5b6e69}.dwg-warn{padding:6px 8px;border-radius:8px;background:#fff6e5;color:#8a4b00}'+
    '.dwg-list{display:flex;flex-direction:column;gap:4px}.dwg-item{display:flex;align-items:center;gap:8px;width:100%;padding:7px 9px;border:1px solid #e1ebe8;border-radius:9px;background:#fff;text-align:left;cursor:pointer;font:inherit}.dwg-item:hover{border-color:#9cc3ee}.dwg-item.on{border-color:'+SEL+';background:#fff0f8}.dwg-item i{flex:0 0 10px;height:10px;border:2px solid '+COLOR+';border-radius:2px}.dwg-item.on i{border-color:'+SEL+';background:'+SEL+'}.dwg-item span{flex:1;min-width:0}.dwg-item b{display:block;font-size:12.5px;color:#1d2b29;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dwg-item small{display:block;font-size:10.5px;color:#6b7c77;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dwg-item em{font-style:normal;font-size:11px;color:#41544f;white-space:nowrap}'+
    '.dwg-sel{padding:10px 12px;border-top:1px solid #e1ebe8;background:#fff8fc}.dwg-sel h3{margin:0 0 2px;font-size:13.5px;color:#9d0057}.dwg-sel p{margin:0 0 8px;font-size:11.5px;color:#41544f;line-height:1.4}'+
    '.dwg-acts{display:flex;flex-wrap:wrap;gap:6px}.dwg-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:8px 11px;border:1px solid #c9dad5;border-radius:9px;background:#fff;color:#0b4f44;font-size:12px;font-weight:800;cursor:pointer}.dwg-btn.primary{background:#0b4f44;border-color:#0b4f44;color:#fff}.dwg-btn.pink{background:'+SEL+';border-color:'+SEL+';color:#fff}.dwg-btn.grow{flex:1 1 auto}'+
    '.dwg-foot{display:flex;gap:6px;padding:8px 12px;border-top:1px solid #e1ebe8}'+
    '.dwg-busy{display:flex;align-items:center;gap:8px;padding:10px;border-radius:10px;background:#f3f9f7;font-size:12px;color:#0b4f44}'+
    '.dwg-toggle{position:fixed;left:10px;bottom:64px;z-index:10029;display:none;align-items:center;gap:7px;height:40px;padding:0 13px;border:0;border-radius:12px;background:'+COLOR+';color:#fff;box-shadow:0 6px 18px rgba(10,80,160,.3);font:800 11px Arial,sans-serif;cursor:pointer}.dwg-toggle.visible{display:flex}'+
    '.dwg-lbl{background:none;border:0}.dwg-lbl span{position:absolute;left:0;top:0;transform:translate(-50%,-50%);color:#0a4f99;font:600 10px Arial,sans-serif;white-space:nowrap;-webkit-text-stroke:2.5px #fff;paint-order:stroke fill;pointer-events:none}.dwg-lbl.main span{color:#062b55;font-weight:800;font-size:11px}'+
    '.dwg-pop b{color:#9d0057}.dwg-pop .dwg-acts{margin-top:7px}'+
    'body.pt-open .dwg-toggle,body.mc-open .dwg-toggle{visibility:hidden}'+
    '@media(max-width:760px){.dwg-panel{left:6px;right:6px;top:auto;bottom:calc(var(--st-nav-h,60px) + 8px);width:auto;max-height:60vh;max-height:60dvh}.dwg-toggle{bottom:calc(var(--st-nav-h,60px) + 62px + env(safe-area-inset-bottom,0px))}}';
  document.head.appendChild(css);

  var panel=document.createElement('aside');panel.className='dwg-panel';panel.id='dwgPanel';panel.setAttribute('aria-label','Gambar ukur DWG');
  document.body.appendChild(panel);
  var toggle=document.createElement('button');toggle.type='button';toggle.className='dwg-toggle';toggle.id='dwgToggle';toggle.innerHTML='<i class="fas fa-ruler-combined" aria-hidden="true"></i><span>Gambar DWG</span>';
  document.body.appendChild(toggle);
  var fileInput=document.createElement('input');fileInput.type='file';fileInput.accept='.dwg,.dxf';fileInput.hidden=true;document.body.appendChild(fileInput);
  L.DomEvent.disableClickPropagation(panel);L.DomEvent.disableScrollPropagation(panel);L.DomEvent.disableClickPropagation(toggle);

  function syncToggle(){
    toggle.classList.toggle('visible',!!st.raw&&!st.panelOpen);
    // Diletakkan di samping tombol Eksplorasi Bidang bila tombol itu tampil.
    var fe=document.querySelector('.field-explorer-toggle'),r=fe&&fe.getBoundingClientRect();
    if(r&&r.width&&getComputedStyle(fe).visibility!=='hidden'){toggle.style.left=(r.right+8)+'px';toggle.style.bottom=(window.innerHeight-r.bottom)+'px';}
    else{toggle.style.left='';toggle.style.bottom='';}
  }
  var lastShp=-1;
  setInterval(function(){if(st.raw&&!st.panelOpen)syncToggle();var n=shpCount();if(n!==lastShp){lastShp=n;if(st.panelOpen&&!st.busy&&!panel.contains(document.activeElement))render();}},1500);
  window.addEventListener('resize',syncToggle);
  function openPanel(){
    st.panelOpen=true;panel.classList.add('open');
    var fx=$('fieldExplorer');if(fx&&fx.classList.contains('open')){var c=$('closeFieldExplorer');if(c)c.click();}
    if(isPhone()){var u=ux();if(u.hideResult)u.hideResult(true);}
    render();syncToggle();
  }
  function closePanel(){st.panelOpen=false;panel.classList.remove('open');syncToggle();}
  toggle.addEventListener('click',openPanel);

  function shpCount(){var e=window.sobatExplorer;return e&&e.features?e.features().length:0;}
  function filtered(){
    var q=st.query.trim().toLowerCase();if(!q)return st.features;
    var parts=q.split(/\s+/);
    return st.features.filter(function(f){var s=f.properties.__SEARCH;return parts.every(function(p){return s.indexOf(p)>=0;});});
  }
  function itemHtml(f){
    var p=f.properties,sub=p.__DWG_TEXTS.filter(function(t){return t!==p.__DWG_LABEL;}).slice(0,4).join(' • ');
    return '<button type="button" class="dwg-item'+(f===st.selected?' on':'')+'" data-dwg-id="'+p.__DWG_ID+'"><i></i><span><b>'+esc(p.__DWG_LABEL)+'</b>'+(sub?'<small>'+esc(sub)+'</small>':'')+'</span><em>'+num(p.__DWG_AREA)+' m²</em></button>';
  }
  function renderList(){
    var box=$('dwgList');if(!box)return;
    var list=filtered(),shown=list.slice(0,300);
    box.innerHTML=shown.length?shown.map(itemHtml).join('')+(list.length>300?'<p class="dwg-note">Menampilkan 300 dari '+num(list.length)+' bidang. Persempit pencarian.</p>':''):'<p class="dwg-note">'+(st.query?'Tidak ada bidang yang cocok dengan “'+esc(st.query)+'”.':'Belum ada bidang.')+'</p>';
    var c=$('dwgCount');if(c)c.textContent=st.query?num(list.length)+' cocok':num(st.features.length)+' bidang';
  }
  function selHtml(){
    var f=st.selected;if(!f)return '';
    var p=f.properties,nb=shpCount();
    return '<div class="dwg-sel"><h3><i class="fas fa-object-group" aria-hidden="true"></i> '+esc(p.__DWG_LABEL)+'</h3>'+
      '<p>Luas gambar '+num(p.__DWG_AREA,1)+' m²'+(p.__DWG_TEXTS.length?'<br>'+esc(p.__DWG_TEXTS.slice(0,6).join(' • ')):'')+'<br>'+(nb?num(nb)+' bidang SHP siap jadi sandingan.':'Belum ada SHP sedesa; sandingan memakai bidang DWG.')+'</p>'+
      '<div class="dwg-acts"><button type="button" class="dwg-btn pink grow" data-peta-telaah="dwg"><i class="fas fa-map" aria-hidden="true"></i>Peta Telaah Spasial</button><button type="button" class="dwg-btn primary" data-dwg-act="analisis"><i class="fas fa-chart-pie" aria-hidden="true"></i>Analisis</button><button type="button" class="dwg-btn" data-dwg-act="zoom" title="Perbesar ke bidang" aria-label="Perbesar ke bidang"><i class="fas fa-search-plus" aria-hidden="true"></i></button></div></div>';
  }
  function render(){
    if(!st.panelOpen)return;
    var head='<header class="dwg-head"><i class="ic fas fa-ruler-combined" aria-hidden="true"></i><div><h2>Gambar Ukur DWG</h2><p>'+esc(st.fileName||'Bidang baru dari gambar CAD (DWG/DXF)')+'</p></div><button type="button" class="dwg-x" data-dwg-act="close" aria-label="Tutup panel">×</button></header>';
    if(st.busy){panel.innerHTML=head+'<div class="dwg-body"><div class="dwg-busy"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i><span id="dwgBusyText">'+esc(st.busyText||'Membaca gambar…')+'</span></div></div>';return;}
    if(!st.raw){
      panel.innerHTML=head+'<div class="dwg-body"><div class="dwg-drop" data-dwg-act="pick" role="button" tabindex="0"><i class="fas fa-upload" aria-hidden="true"></i><b>Pilih berkas DWG atau DXF</b><span>Gambar ukur dengan koordinat TM-3 (atau UTM). Bidang dibentuk otomatis dari garis batas.</span></div>'+
        (st.error?'<p class="dwg-note dwg-warn" style="margin-top:8px"><i class="fas fa-exclamation-circle" aria-hidden="true"></i> '+esc(st.error)+'</p>':'')+
        '<p class="dwg-note" style="margin-top:8px">Bidang DWG bisa ditumpangkan dengan SHP sedesa dari KKP (unggah lewat Analisis Spasial). Berkas diproses di perangkat ini, tidak dikirim ke server.</p></div>';
      return;
    }
    var R=st.raw,bound=new Set(st.boundary||[]);
    var chips=layerNames('rings').concat(layerNames('lines')).filter(function(v,i,a){return a.indexOf(v)===i;}).map(function(n){var c=R.layers[n];return '<label class="dwg-chip"><input type="checkbox" data-dwg-bound="'+esc(n)+'"'+(bound.has(n)?' checked':'')+'>'+esc(n)+' <small>'+num(c.rings+c.lines)+'</small></label>';}).join('');
    var tl=layerNames('texts').map(function(n){return '<option value="'+esc(n)+'"'+(n===st.labelLayer?' selected':'')+'>'+esc(n)+' ('+num(R.layers[n].texts)+' teks)</option>';}).join('');
    panel.innerHTML=head+
      '<div class="dwg-body">'+
        '<div class="dwg-sum"><div><b>'+num(st.features.length)+'</b><span>bidang</span></div><div><b>'+num(R.texts.length)+'</b><span>teks</span></div><div><b>'+num(shpCount())+'</b><span>bidang SHP</span></div></div>'+
        st.warn.map(function(w){return '<p class="dwg-note dwg-warn"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> '+esc(w)+'</p>';}).join('')+
        '<div class="dwg-search"><i class="fas fa-search" aria-hidden="true"></i><input id="dwgSearch" type="search" placeholder="Cari bidang: nomor, nama, NIB…" value="'+esc(st.query)+'" autocomplete="off"></div>'+
        '<p class="dwg-cap">Label DWG di peta</p><div class="dwg-seg" role="group" aria-label="Label DWG">'+[['none','Sembunyikan'],['bidang','Label bidang'],['all','Semua teks']].map(function(o){return '<button type="button" data-dwg-label="'+o[0]+'" class="'+(st.labelMode===o[0]?'on':'')+'">'+o[1]+'</button>';}).join('')+'</div>'+
        '<label class="dwg-switch"><span>Tampilkan gambar DWG di peta</span><input type="checkbox" data-dwg-show'+(st.shown?' checked':'')+'></label>'+
        '<label class="dwg-switch"><span>Garis gambar lainnya (jalan, saluran, dll.)</span><input type="checkbox" data-dwg-lines'+(st.showLines?' checked':'')+'></label>'+
        '<details class="dwg-set"><summary><i class="fas fa-sliders-h" aria-hidden="true"></i> Pengaturan gambar</summary><div>'+
          '<div class="dwg-row"><label for="dwgCrs">Koordinat</label><select id="dwgCrs">'+CRS_OPTS.map(function(o){return '<option value="'+o[0]+'"'+(o[0]===st.crs?' selected':'')+'>'+o[1]+(o[0]==='auto'&&st.crs==='auto'&&st.crsLabel?' ('+esc(st.crsLabel)+')':'')+'</option>';}).join('')+'</select></div>'+
          '<p class="dwg-cap">Layer batas bidang</p><div class="dwg-chips">'+chips+'</div>'+
          '<div class="dwg-row"><label for="dwgLabelLayer">Label bidang</label><select id="dwgLabelLayer"><option value="">Nomor urut</option>'+tl+'</select></div>'+
          '<p class="dwg-note">Bidang dibentuk dari garis dan polyline pada layer batas yang dicentang. Teks di dalam bidang dipakai untuk label dan pencarian.</p>'+
        '</div></details>'+
        '<p class="dwg-cap" style="display:flex;justify-content:space-between"><span>Daftar bidang</span><span id="dwgCount" style="letter-spacing:0;text-transform:none"></span></p><div class="dwg-list" id="dwgList"></div>'+
      '</div>'+selHtml()+
      '<footer class="dwg-foot"><button type="button" class="dwg-btn grow" data-dwg-act="pick"><i class="fas fa-folder-open" aria-hidden="true"></i>Ganti berkas</button>'+(shpCount()?'':'<button type="button" class="dwg-btn grow" data-dwg-act="shp"><i class="fas fa-clone" aria-hidden="true"></i>Unggah SHP sedesa</button>')+'<button type="button" class="dwg-btn" data-dwg-act="remove" title="Hapus DWG dari peta" aria-label="Hapus DWG dari peta"><i class="fas fa-trash-alt" aria-hidden="true"></i></button></footer>';
    renderList();
  }
  function rebuild(msg){
    try{build();draw();render();if(msg)toast(msg,3000);notify();}
    catch(err){toast(err.message||'Gambar tidak dapat diproses.',5000);}
  }
  panel.addEventListener('click',function(ev){
    var t=ev.target.closest('[data-dwg-act],[data-dwg-id],[data-dwg-label]');if(!t)return;
    if(t.hasAttribute('data-dwg-id')){var f=st.byId[t.getAttribute('data-dwg-id')];if(f)select(f,{zoom:true});return;}
    if(t.hasAttribute('data-dwg-label')){st.labelMode=t.getAttribute('data-dwg-label');applyVisibility();render();var need=st.labelMode==='all'?19:17.5;if(st.labelMode!=='none'&&map.getZoom()<need)toast(st.labelMode==='all'?'Semua teks DWG tampil saat peta diperbesar lebih dekat (zoom 19 ke atas).':'Label bidang DWG tampil saat peta diperbesar (zoom 18 ke atas).',3500);return;}
    var a=t.getAttribute('data-dwg-act');
    if(a==='close')closePanel();
    else if(a==='pick')fileInput.click();
    else if(a==='zoom'&&st.selected)fit(st.selected);
    else if(a==='analisis'&&st.selected)analyse(st.selected);
    else if(a==='remove')removeAll();
    else if(a==='shp'){closePanel();var u=$('uploadToggle');if(u)u.click();}
  });
  panel.addEventListener('keydown',function(ev){var d=ev.target.closest&&ev.target.closest('.dwg-drop');if(d&&(ev.key==='Enter'||ev.key===' ')){ev.preventDefault();fileInput.click();}
    if(ev.target.id==='dwgSearch'&&ev.key==='Enter'){ev.preventDefault();var l=filtered();if(l.length)select(l[0],{zoom:true});}});
  panel.addEventListener('input',function(ev){if(ev.target.id==='dwgSearch'){st.query=ev.target.value;renderList();}});
  panel.addEventListener('change',function(ev){
    var t=ev.target;
    if(t.hasAttribute('data-dwg-show')){st.shown=t.checked;applyVisibility();}
    else if(t.hasAttribute('data-dwg-lines')){st.showLines=t.checked;applyVisibility();}
    else if(t.id==='dwgCrs'){st.crs=t.value;rebuild('Sistem koordinat diganti.');if(st.features.length)fit({type:'FeatureCollection',features:st.features});}
    else if(t.id==='dwgLabelLayer'){st.labelLayer=t.value||'-';rebuild();}
    else if(t.hasAttribute('data-dwg-bound')){var n=t.getAttribute('data-dwg-bound'),s=new Set(st.boundary||[]);if(t.checked)s.add(n);else s.delete(n);st.boundary=Array.from(s);rebuild(num(st.features.length)+' bidang terbentuk.');}
  });
  fileInput.addEventListener('change',function(){var f=this.files&&this.files[0];this.value='';if(f)load(f);});

  /* ---------- Memilih dan menganalisis ---------- */
  function select(f,opts){
    opts=opts||{};st.selected=f;restyle();
    if(st.layer&&st.layer.eachLayer)st.layer.eachLayer(function(l){if(l.feature===f&&l.bringToFront)l.bringToFront();});
    if(opts.zoom)fit(f);
    if(opts.popup){
      var p=f.properties;
      L.popup({className:'dwg-pop',maxWidth:280,autoPanPaddingTopLeft:[20,80]}).setLatLng(opts.popup).setContent('<div class="dwg-pop"><b>'+esc(p.__DWG_LABEL)+'</b><br>Bidang gambar ukur DWG • '+num(p.__DWG_AREA,1)+' m²'+(p.__DWG_TEXTS.length>1?'<br><small>'+esc(p.__DWG_TEXTS.slice(0,4).join(' • '))+'</small>':'')+'<div class="dwg-acts"><button type="button" class="dwg-btn pink" data-peta-telaah="dwg"><i class="fas fa-map" aria-hidden="true"></i>Peta Telaah</button><button type="button" class="dwg-btn primary" data-dwg-pop="analisis"><i class="fas fa-chart-pie" aria-hidden="true"></i>Analisis</button></div></div>').openOn(map);
    }
    if(st.panelOpen){render();var on=panel.querySelector('.dwg-item.on');if(on&&opts.scroll!==false)on.scrollIntoView({block:'nearest'});}
  }
  document.addEventListener('click',function(ev){var b=ev.target.closest&&ev.target.closest('[data-dwg-pop="analisis"]');if(b&&st.selected){map.closePopup();analyse(st.selected);}});
  document.addEventListener('click',function(ev){if(ev.target.closest&&ev.target.closest('[data-peta-telaah="dwg"]'))map.closePopup();},true);
  function analyse(f){
    if(typeof window.runAnalysis!=='function'){toast('Mesin analisis belum siap.',3000);return;}
    window.sobatSpatialSource={type:'dwg',fileName:st.fileName,label:'Gambar ukur DWG • '+st.fileName};
    if(isPhone())closePanel();
    try{window.runAnalysis({type:'FeatureCollection',features:[f]});}catch(_e){toast('Analisis gagal dijalankan.',3500);}
  }
  // Kartu di panel hasil analisis: bidang yang dianalisis berasal dari DWG → tombol Peta Telaah.
  document.addEventListener('sobat:analysis-rendered',function(ev){
    var d=ev.detail||{},body=d.body,m=d.model;if(!body||!m||m.mode!=='polygon')return;
    var g=m.geojson,list=g&&(g.type==='FeatureCollection'?g.features:[g]),f=(list||[]).filter(function(x){return x&&x.properties&&x.properties.__SOBAT_DWG;})[0];
    setTimeout(function(){
      var old=body.querySelector('.dwg-res-card');if(old)old.remove();if(!f)return;
      var card=document.createElement('div');card.className='st-card dwg-res-card';
      card.innerHTML='<div class="st-card-title">Bidang gambar ukur DWG<span class="st-field-badge">'+esc(f.properties.__DWG_LABEL)+'</span></div><p class="dwg-note" style="margin:4px 0 8px">'+esc(st.fileName)+' • luas gambar '+num(f.properties.__DWG_AREA,1)+' m²</p><button type="button" class="st-nb-telaah" data-peta-telaah="dwg"><i class="fas fa-map" aria-hidden="true"></i>Buat Peta Telaah Spasial dari bidang DWG</button>';
      if(st.selected!==f)st.selected=f;
      var anchor=body.querySelector('.st-field-card');if(anchor)anchor.parentNode.insertBefore(card,anchor.nextSibling);else body.insertBefore(card,body.firstChild);
    },0);
  });

  /* ---------- Memuat berkas ---------- */
  var worker=null,jobId=0,jobs={};
  function getWorker(){
    if(worker)return worker;
    worker=new Worker('js/dwg-worker.js?v=1',{type:'module'});
    worker.onmessage=function(ev){var m=ev.data||{},j=jobs[m.id];if(!j)return;if(m.progress){j.progress(m.progress);return;}delete jobs[m.id];if(m.ok)j.resolve(m.data);else j.reject(new Error(m.error));};
    worker.onerror=function(ev){Object.keys(jobs).forEach(function(k){jobs[k].reject(new Error('Pembaca DWG gagal dimuat'+(ev&&ev.message?': '+ev.message:'')+'. Gunakan peramban terbaru (Chrome/Edge/Firefox).'));delete jobs[k];});worker=null;};
    return worker;
  }
  function parse(buffer,kind,progress){
    return new Promise(function(resolve,reject){var id=++jobId;jobs[id]={resolve:resolve,reject:reject,progress:progress||function(){}};try{getWorker().postMessage({id:id,buffer:buffer,kind:kind},[buffer]);}catch(e){delete jobs[id];reject(e);}});
  }
  function setBusy(on,text){st.busy=on;st.busyText=text||'';if(on&&!st.panelOpen)openPanel();else render();}
  function load(file){
    var ext=String(file.name||'').split('.').pop().toLowerCase();
    if(ext!=='dwg'&&ext!=='dxf'){toast('Gunakan berkas .dwg atau .dxf.',3500);return Promise.resolve(false);}
    if(file.size>MAX_FILE){toast('Ukuran berkas melebihi 60 MB.',4000);return Promise.resolve(false);}
    st.error='';setBusy(true,'Menyiapkan pembaca DWG… (pertama kali ±8 MB)');
    var t0=Date.now();
    return file.arrayBuffer().then(function(buf){
      return parse(buf,ext,function(){var b=$('dwgBusyText');if(b)b.textContent='Membaca '+file.name+'…';});
    }).then(function(raw){
      var prev={raw:st.raw,boundary:st.boundary,labelLayer:st.labelLayer,crs:st.crs};
      st.raw=raw;st.fileName=file.name;st.boundary=null;st.labelLayer='';st.query='';st.crs='auto';st.shown=true;
      try{build();}catch(err){st.raw=prev.raw;st.boundary=prev.boundary;st.labelLayer=prev.labelLayer;st.crs=prev.crs;throw err;}
      st.busy=false;draw();openPanel();
      var all={type:'FeatureCollection',features:st.features.length?st.features:[]};
      if(st.features.length)fit(all);else if(st.context&&st.context.length)map.fitBounds(L.polyline(st.context.map(function(r){return r.map(function(c){return [c[1],c[0]];});})).getBounds());
      toast(st.features.length?num(st.features.length)+' bidang dibaca dari '+file.name+' ('+st.crsLabel+', '+((Date.now()-t0)/1000).toFixed(1)+' dtk).':'Gambar dimuat, tetapi belum ada bidang tertutup. Atur layer batas bidang.',5000);
      notify();
      return true;
    }).catch(function(err){
      st.busy=false;st.error=err&&err.message?err.message:'Berkas tidak dapat dibaca.';
      if(!st.panelOpen)openPanel();else render();
      toast(st.error,6000);return false;
    });
  }
  function removeAll(){
    clearMap();map.closePopup();
    st.raw=null;st.features=[];st.byId={};st.selected=null;st.fileName='';st.context=null;st.textPts=null;st.warn=[];st.query='';
    closePanel();notify();toast('Gambar DWG dihapus dari peta.',2500);
  }
  function notify(){try{document.dispatchEvent(new CustomEvent('sobat:dwg-changed',{detail:{loaded:!!st.raw,count:st.features.length}}));}catch(_e){}}

  // Berkas DWG/DXF dari kotak unggah atau seret ke layar diarahkan ke modul ini sebelum alur SHP/KML.
  window.addEventListener('change',function(ev){
    var input=ev.target;if(!input||input.id!=='uploadFile')return;
    var f=input.files&&input.files[0];if(!f)return;
    var ext=String(f.name||'').split('.').pop().toLowerCase();if(ext!=='dwg'&&ext!=='dxf')return;
    ev.stopImmediatePropagation();input.value='';
    var box=$('uploadBox');if(box){box.classList.remove('open','is-processing','upload-result-visible');var tg=$('uploadToggle');if(tg)tg.setAttribute('aria-expanded','false');}
    load(f);
  },true);
  (function patchUploadUi(){
    var input=$('uploadFile');if(input)input.accept='.kml,.zip,.dwg,.dxf';
    var sub=document.querySelector('#uploadDrop .st-dropzone-sub');if(sub)sub.textContent='KML, ZIP Shapefile, atau DWG/DXF gambar ukur';
    var card=document.querySelector('#stDropOverlay .st-drop-card span');if(card)card.textContent='ZIP Shapefile, KML, DWG/DXF, atau PDF KKPR';
  })();

  window.sobatDwg={
    loaded:function(){return !!st.raw;},
    features:function(){return st.features;},
    fileName:function(){return st.fileName;},
    crsLabel:function(){return st.crsLabel;},
    isDwg:function(f){return !!(f&&f.properties&&f.properties.__SOBAT_DWG);},
    label:function(f){return f&&f.properties?f.properties.__DWG_LABEL:'';},
    texts:function(f){return f&&f.properties?f.properties.__DWG_TEXTS:[];},
    area:function(f){return f&&f.properties?f.properties.__DWG_AREA:0;},
    selected:function(){return st.selected;},
    select:function(f,o){if(f)select(f,o||{});},
    find:function(q){var s=st.query;st.query=q||'';var r=filtered();st.query=s;return r;},
    openFile:function(){fileInput.click();},
    load:load,
    openPanel:openPanel
  };
})();
