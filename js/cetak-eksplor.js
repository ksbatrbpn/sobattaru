/*
 * SOBAT TARU — Cetak 1 halaman dari menu Eksplorasi Bidang.
 * Tombol "Cetak 1 Halaman" hanya ada di kartu bidang terpilih pada Eksplorasi Bidang.
 * Hasilnya satu lembar A4 (dapat disimpan sebagai PDF) berisi:
 *  - data bidang (NIB, tipe hak, desa/kelurahan, kecamatan, luas),
 *  - peta bidang di atas citra satelit (kompas, skala, grid koordinat),
 *  - peta dan ringkasan hasil analisis LSD serta LP2B (status, kelas, luas irisan, persentase).
 */
(function(){
  'use strict';
  if(!window.L||!window.map)return;
  function esc(value){return String(value==null?'':value).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function toast(text,duration){var c=window.sobatPrintState&&window.sobatPrintState();if(c&&c.showToast)c.showToast(text,duration);else if(window.sobatUx&&window.sobatUx.showToast)window.sobatUx.showToast(text,duration);}
  function fileToken(value){return String(value||'').normalize('NFKD').replace(/[̀-ͯ]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);}
  function boxOf(input){
    var box=[Infinity,Infinity,-Infinity,-Infinity];
    (function walk(v){if(!v)return;if(v.type==='FeatureCollection'){(v.features||[]).forEach(walk);return;}if(v.type==='Feature'){walk(v.geometry);return;}if(v.coordinates)(function coords(c){if(typeof c[0]==='number'){box[0]=Math.min(box[0],c[0]);box[1]=Math.min(box[1],c[1]);box[2]=Math.max(box[2],c[0]);box[3]=Math.max(box[3],c[1]);}else c.forEach(coords);})(v.coordinates);})(input);
    return isFinite(box[0])?box:null;
  }
  function overlaps(a,b){return !(a[0]>b[2]||a[2]<b[0]||a[1]>b[3]||a[3]<b[1]);}
  function widen(b,k){var dx=Math.max((b[2]-b[0])*k,0.0015),dy=Math.max((b[3]-b[1])*k,0.0015);return [b[0]-dx,b[1]-dy,b[2]+dx,b[3]+dy];}
  function dms(value,isLat){var dir=isLat?(value<0?'LS':'LU'):(value<0?'BB':'BT'),abs=Math.abs(value),deg=Math.floor(abs),minF=(abs-deg)*60,min=Math.floor(minF),sec=Math.round((minF-min)*600)/10;if(sec>=60){sec=0;min++;}if(min>=60){min=0;deg++;}var t=sec.toFixed(1).replace('.',',');if(sec<10)t='0'+t;return deg+'°'+String(min).padStart(2,'0')+'′'+t+'″ '+dir;}

  var LAYERS=[
    {id:'lsd',title:'Lahan Sawah yang Dilindungi (LSD)',short:'LSD',color:'#0fa3a3'},
    {id:'lp2b',title:'LP2B Hasil Verifikasi Usulan 2026',short:'LP2B',color:'#1f9d55',note:'Data hasil verifikasi usulan, belum merupakan penetapan (menunggu Keputusan Bupati).'}
  ];

  function explorer(){return window.sobatExplorer||null;}
  function selectedFeature(){var e=explorer();if(!e||!e.features)return null;var i=e.selectedIndex(),list=e.features()||[];return i>=0?list[i]||null:null;}
  // Hasil analisis terakhir harus milik bidang yang sedang dipilih di Eksplorasi Bidang.
  function analysisFor(feature){
    var c=typeof window.sobatPrintState==='function'?window.sobatPrintState():null;
    if(!c||!c.model||c.model.mode!=='polygon'||!feature)return null;
    var g=c.model.geojson,list=g&&g.type==='FeatureCollection'?g.features||[]:g?[g]:[];
    return list.indexOf(feature)>=0?c:null;
  }
  function overlayData(def,bbox){
    var layer=window[def&&def.layer],features=[],legend=[],seen=Object.create(null);
    if(!layer||!layer.eachLayer)return {features:features,legend:legend};
    var c=window.sobatPrintState&&window.sobatPrintState();
    layer.eachLayer(function(sub){
      var f=sub.feature;if(!f||!f.geometry)return;
      var b=null;try{var lb=sub.getBounds();b=[lb.getWest(),lb.getSouth(),lb.getEast(),lb.getNorth()];}catch(_e){b=boxOf(f);}
      if(!b||!overlaps(b,bbox))return;
      var o=sub.options||{},color=o.fillColor||o.color||'#888',label=(c&&c.featureValue?c.featureValue(def,f):'')||def.title;
      if(!seen[label+'|'+color]){seen[label+'|'+color]=1;legend.push({label:label,color:color});}
      features.push({type:'Feature',properties:{c:color},geometry:f.geometry});
    });
    return {features:features,legend:legend};
  }

  function build(){
    var e=explorer(),feature=selectedFeature();
    if(!feature){toast('Pilih bidang di Eksplorasi Bidang terlebih dahulu.',4200);return;}
    var c=analysisFor(feature);
    if(!c){toast('Analisis bidang masih berjalan. Tunggu sampai hasilnya tampil, lalu cetak lagi.',4200);return;}
    var reportWindow=window.open('','_blank');
    if(!reportWindow){toast('Tab baru diblokir browser. Izinkan pop-up untuk mencetak.',5200);return;}
    try{reportWindow.document.write('<!doctype html><title>Menyiapkan cetak…</title><body style="font:14px Arial;padding:24px;color:#0b4a40">Menyiapkan lembar cetak…</body>');}catch(_e){}
    var ready=c.villagesReady&&c.villagesReady.then?c.villagesReady:Promise.resolve();
    // Nomor register dari Google Sheet (js/akses-cetak.js); null bila fitur akses belum aktif.
    var reg=window.sobatAkses?window.sobatAkses.daftar('eksplor',regData(e,feature,c)):Promise.resolve(null);
    Promise.all([reg,Promise.race([ready,new Promise(function(r){setTimeout(r,2500);})])]).then(function(r){write(reportWindow,e,feature,analysisFor(feature)||c,r[0]);}).catch(function(){write(reportWindow,e,feature,c,null);});
  }
  function regData(e,feature,c){
    var v=function(k){var x=e.value?e.value(feature,k):'';return String(x==null?'':x).trim();},m=c.model||{};
    return {desa:v('village')||((c.villages||[])[0]||{}).name||'',kecamatan:v('district')||((c.villages||[])[0]||{}).kecamatan||m.kecamatan||'',
      koordinat:m.latlng?m.latlng.lat.toFixed(6)+', '+m.latlng.lng.toFixed(6):'',luas:Math.round((m.total||0)*100)/100,ket:v('nib')?'NIB '+v('nib'):'Bidang Eksplorasi'};
  }

  function write(reportWindow,e,feature,c,reg){
    var st=window.sobatAkses?window.sobatAkses.stempel(reg):{css:'',blok:'',meta:'',tanda:''};
    var model=c.model,v=function(k){var x=e.value?e.value(feature,k):'';x=String(x==null?'':x).trim();return x;};
    var village=v('village')||((c.villages||[])[0]||{}).name||'',district=v('district')||((c.villages||[])[0]||{}).kecamatan||model.kecamatan||'';
    var nib=v('nib'),right=v('right'),cad=e.cadastral?Number(e.cadastral(feature)):0;
    var geomArea=model.total||0,now=new Date();
    var stamp=now.toLocaleString('id-ID',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
    var filename=['SOBATTARU','Eksplor',nib?'NIB_'+fileToken(nib):'Bidang',fileToken(village),String(now.getHours()).padStart(2,'0')+String(now.getMinutes()).padStart(2,'0')+String(now.getSeconds()).padStart(2,'0')].filter(Boolean).join('_');
    var bbox=boxOf(feature)||[116.8,-8.9,116.9,-8.8],view=widen(bbox,0.6),center=[(bbox[1]+bbox[3])/2,(bbox[0]+bbox[2])/2];
    var u=function(p){return new URL(p,location.href).href;};
    function pct(a){return c.fmtPct(a,geomArea);}

    var panels=LAYERS.map(function(L0){
      var def=(c.defs||[]).filter(function(d){return d.id===L0.id;})[0]||{id:L0.id,title:L0.title},r=(model.results||[]).filter(function(x){return x.def.id===L0.id;})[0];
      var data=overlayData(def,view),hit=!!(r&&r.inside&&r.area>0),cats=hit?(r.categories||[]).filter(function(x){return x.area>0;}):[];
      var rows=cats.map(function(x){var color=(data.legend.filter(function(l){return l.label===x.name;})[0]||{}).color||L0.color;return '<tr><td><i class="sw" style="background:'+esc(color)+'"></i>'+esc(x.name)+'</td><td>'+esc(c.fmtArea(x.area))+'</td><td>'+esc(pct(x.area))+'</td></tr>';}).join('');
      if(hit&&cats.length>1)rows+='<tr class="tot"><td>Total irisan</td><td>'+esc(c.fmtArea(r.area))+'</td><td>'+esc(pct(r.area))+'</td></tr>';
      if(hit&&!cats.length)rows='<tr class="tot"><td>Irisan</td><td>'+esc(c.fmtArea(r.area))+'</td><td>'+esc(pct(r.area))+'</td></tr>';
      var status=r&&r.pending?'<span class="pill grey">Data belum dimuat</span>':hit?'<span class="pill '+(L0.id==='lsd'?'red':'amber')+'">Beririsan • '+esc(pct(r.area))+'</span>':'<span class="pill green">Tidak beririsan</span>';
      var outside=hit?'':'<p class="none">Bidang tidak beririsan dengan '+esc(L0.short)+'.'+(data.features.length?' Kawasan '+esc(L0.short)+' terdekat di sekitar bidang ditampilkan pada peta.':'')+'</p>';
      return {id:L0.id,data:data.features,legend:data.legend,html:
        '<section class="panel"><div class="ph"><h3>'+esc(L0.title)+'</h3>'+status+'</div>'+(def.legal?'<small class="legal">'+esc(def.legal)+'</small>':'')+
        '<div class="mini-frame"><div class="mini-map" data-layer="'+L0.id+'"></div><div class="mini-scale"></div></div>'+
        (rows?'<table class="rt"><thead><tr><th>Kelas</th><th>Luas irisan</th><th>%</th></tr></thead><tbody>'+rows+'</tbody></table>':'')+outside+
        (L0.note&&hit?'<p class="note">* '+esc(L0.note)+'</p>':'')+'</section>'};
    });

    var areaText=cad>0?c.fmtArea(cad)+' (kadastral)':c.fmtArea(geomArea)+' (geometri)';
    var head='<header class="head"><div class="brand-wrap"><img class="logo" src="'+u('assets/sobat-taru-logo.svg')+'" alt=""><div class="brand">SOBAT TARU<small>Sumbawa Barat dalam Tata Ruang</small></div></div><div class="meta">Lembar Analisis Bidang<br>Eksplorasi Bidang • dicetak '+esc(stamp)+(st.meta?'<br><b>'+esc(st.meta)+'</b>':'')+'</div></header>';
    var ident='<div class="ident">'+
      '<div><small>NIB</small><b>'+esc(nib||'Tidak tersedia')+'</b><em>'+esc(right||'Tipe hak tidak tersedia')+'</em></div>'+
      '<div><small>Desa/Kelurahan</small><b>'+esc(village||'—')+'</b><em>Kec. '+esc(district||'—')+'</em></div>'+
      '<div><small>Luas bidang</small><b>'+esc(areaText)+'</b>'+(cad>0?'<em>Geometri: '+esc(c.fmtArea(geomArea))+'</em>':'')+'</div>'+
      '<div><small>Titik tengah (WGS84)</small><b>'+esc(dms(center[0],true))+'<br>'+esc(dms(center[1],false))+'</b></div></div>';
    var main='<div class="sec-row"><h2 class="sec">Peta Bidang • Citra Satelit</h2><span class="sec-sub">Sumber citra: Google Satellite</span></div>'+
      '<div class="map-frame"><div class="main-map"></div><div class="carto"><div class="compass"><span>U</span><img src="'+u('assets/app/compass-rose.png')+'" alt=""></div><div class="scale-ratio"></div><div class="scale-bar"></div><div class="scale-labels"></div></div>'+
      '<div class="map-loc">'+(nib?'<span>NIB '+esc(nib)+'</span>':'')+(village?'<span class="sub">'+esc(village)+(district?', Kec. '+esc(district):'')+'</span>':'')+'</div>'+
      '<div class="map-legend"><i class="sw-poly"></i>Bidang terpilih</div></div>';
    var results='<h2 class="sec">Hasil Analisis LSD dan LP2B</h2><div class="panels">'+panels.map(function(p){return p.html;}).join('')+'</div>';
    var foot='<div class="box-note"><b>Catatan:</b> Hasil SOBAT TARU bersifat indikatif dan bukan produk hukum. Konfirmasikan kepada instansi berwenang.</div>';
    var payload=JSON.stringify({feature:{type:'Feature',properties:{},geometry:feature.geometry},filename:filename,layers:panels.map(function(p){return {id:p.id,data:{type:'FeatureCollection',features:p.data}};})}).replace(/</g,'\\u003c');
    var doc='<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(filename)+'</title><link rel="stylesheet" href="'+u('css/leaflet.css')+'"><style>'+CSS+st.css+'</style></head><body>'+st.tanda+
      '<div class="screen-bar"><span>Pratinjau lembar cetak. Pada dialog cetak, pilih <b>Simpan sebagai PDF</b>.</span><button type="button">Cetak / Simpan PDF</button></div>'+
      '<section class="sheet">'+head+ident+main+results+foot+st.blok+'</section>'+
      '<script src="'+u('js/leaflet.js')+'"><\/script><script>('+sheetMain.toString()+')('+payload+');<\/script></body></html>';
    try{reportWindow.location.replace(URL.createObjectURL(new Blob([doc],{type:'text/html;charset=utf-8'})));}
    catch(_blobError){reportWindow.document.open();reportWindow.document.write(doc);reportWindow.document.close();}
    toast('Lembar cetak dibuka di tab baru. Pilih “Simpan sebagai PDF” pada dialog cetak.',5000);
  }

  // Dijalankan di tab cetak: menggambar peta utama dan dua peta kecil, lalu membuka dialog cetak.
  function sheetMain(report){
    function start(){
      var bar=document.querySelector('.screen-bar button');if(bar)bar.addEventListener('click',function(){window.print();});
      var SAT='https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',pending=0,printed=false;
      function niceDistance(raw){var vals=[5,10,20,25,50,100,200,250,500,1000,2000,2500,5000,10000],best=vals[0];vals.forEach(function(x){if(x<=raw)best=x;});return best;}
      function mpp(m){var c=m.getCenter();return 156543.03392*Math.cos(c.lat*Math.PI/180)/Math.pow(2,m.getZoom());}
      function ratio(m){var den=mpp(m)/0.0002645833333,unit=den<2000?50:den<10000?100:500;return 'Skala ± 1 : '+(Math.max(unit,Math.round(den/unit)*unit)).toLocaleString('id-ID');}
      function finish(){if(printed||pending>0)return;printed=true;setTimeout(function(){document.title=report.filename;window.focus();window.print();},700);}
      function makeMap(el,opts){
        pending++;
        var m=L.map(el,{zoomControl:false,attributionControl:false,fadeAnimation:false,zoomAnimation:false,markerZoomAnimation:false,zoomSnap:0.25});
        var tiles=L.tileLayer(SAT,{maxZoom:21,maxNativeZoom:20}).addTo(m),subject=L.geoJSON(report.feature);
        m.fitBounds(subject.getBounds(),{padding:opts.padding,maxZoom:19,animate:false});
        if(opts.overlay&&opts.overlay.features.length){m.createPane('ov');m.getPane('ov').style.zIndex=360;
          L.geoJSON(opts.overlay,{pane:'ov',interactive:false,smoothFactor:0,style:function(f){var c=(f.properties||{}).c||'#0fa3a3';return{color:c,weight:1.4,opacity:1,fillColor:c,fillOpacity:.5};}}).addTo(m);}
        m.createPane('subj');m.getPane('subj').style.zIndex=450;
        L.geoJSON(report.feature,{pane:'subj',interactive:false,smoothFactor:0,style:function(){return{color:'#ffffff',weight:opts.main?5.5:4.5,opacity:.85,fill:false};}}).addTo(m);
        L.geoJSON(report.feature,{pane:'subj',interactive:false,smoothFactor:0,style:function(){return{color:'#ff008c',weight:opts.main?2.6:2.2,opacity:1,fillColor:'#ff008c',fillOpacity:opts.overlay?0:.06};}}).addTo(m);
        var ready=false;function done(){if(ready)return;ready=true;pending--;finish();}
        tiles.on('load',function(){setTimeout(done,250);});setTimeout(done,6000);
        return m;
      }
      var mainEl=document.querySelector('.main-map'),mm=makeMap(mainEl,{main:true,padding:[90,90]});
      // Grid koordinat sederhana di tepi peta utama.
      (function(){var b=mm.getBounds(),W=b.getWest(),E=b.getEast(),S=b.getSouth(),N=b.getNorth(),frame=mainEl.parentNode;
        function step(span){var s=[1,2,5,10,15,20,30,60,120,300,600],best=s[0];s.forEach(function(x){if(span/x>=3)best=x;});return best;}
        function lab(cls,t,x,y){var n=document.createElement('span');n.className='edge '+cls;n.textContent=t;n.style.left=x+'px';n.style.top=y+'px';frame.appendChild(n);}
        function fmt(v,isLat){var a=Math.abs(v),d=Math.floor(a),mf=(a-d)*60,mi=Math.floor(mf),s=Math.round((mf-mi)*60);if(s>=60){s=0;mi++;}if(mi>=60){mi=0;d++;}return d+'°'+String(mi).padStart(2,'0')+'′'+String(s).padStart(2,'0')+'″'+(isLat?(v<0?' LS':' LU'):(v<0?' BB':' BT'));}
        var ox=mainEl.offsetLeft,oy=mainEl.offsetTop,w=mainEl.clientWidth,h=mainEl.clientHeight,sx=step((E-W)*3600),sy=step((N-S)*3600);
        for(var k=Math.ceil(W*3600/sx);k*sx<=E*3600;k++){var lng=k*sx/3600,x=mm.latLngToContainerPoint([(S+N)/2,lng]).x;if(x<20||x>w-20)continue;L.polyline([[S,lng],[N,lng]],{color:'#fff',weight:.6,opacity:.55,interactive:false}).addTo(mm);lab('top',fmt(lng,false),ox+x,9);lab('bottom',fmt(lng,false),ox+x,frame.clientHeight-9);}
        for(var j=Math.ceil(S*3600/sy);j*sy<=N*3600;j++){var lat=j*sy/3600,y=mm.latLngToContainerPoint([lat,(W+E)/2]).y;if(y<20||y>h-20)continue;L.polyline([[lat,W],[lat,E]],{color:'#fff',weight:.6,opacity:.55,interactive:false}).addTo(mm);lab('left',fmt(lat,true),9,oy+y);lab('right',fmt(lat,true),frame.clientWidth-9,oy+y);}
      })();
      (function(){var m=mpp(mm),dist=niceDistance(m*90),wpx=Math.max(40,Math.min(110,dist/m)),bar=document.querySelector('.scale-bar'),labels=document.querySelector('.scale-labels');
        document.querySelector('.scale-ratio').textContent=ratio(mm);bar.style.width=wpx+'px';
        for(var i=0;i<4;i++){var s=document.createElement('i');s.style.width=(wpx/4)+'px';bar.appendChild(s);}
        for(var j=0;j<=4;j++){var t=document.createElement('span'),v=dist/4*j;t.textContent=(dist>=2000?(v/1000).toLocaleString('id-ID'):Math.round(v))+(j===4?(dist>=2000?' km':' m'):'');t.style.left=(j*25)+'%';labels.appendChild(t);}
      })();
      report.layers.forEach(function(layer){var el=document.querySelector('.mini-map[data-layer="'+layer.id+'"]');if(!el)return;var m=makeMap(el,{overlay:layer.data,padding:[28,28]});var sc=el.parentNode.querySelector('.mini-scale');if(sc)sc.textContent=ratio(m);});
    }
    if(document.readyState==='complete')start();else window.addEventListener('load',start);
  }

  var CSS="@page{size:A4 portrait;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;color:#1d2b29;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:9px;line-height:1.35;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{width:210mm}"+
    ".sheet{width:210mm;height:296mm;display:flex;flex-direction:column;padding:0 9mm 6mm;overflow:hidden}"+
    ".head{flex:0 0 auto;display:flex;justify-content:space-between;align-items:center;margin:0 -9mm;padding:4mm 9mm;background:linear-gradient(110deg,#06352f,#0b4f44 58%,#0f7a63);color:#fff}.brand-wrap{display:flex;align-items:center;gap:9px}.logo{width:38px;height:38px;padding:3px;border-radius:9px;background:#fff;object-fit:contain}.brand{font-size:16px;font-weight:800;letter-spacing:.02em}.brand small{display:block;color:#d7efe7;font-size:8.5px;font-weight:500;letter-spacing:0}.meta{text-align:right;color:#e3f4ee;font-size:8.5px;line-height:1.5}"+
    ".ident{flex:0 0 auto;display:grid;grid-template-columns:1.1fr 1.1fr 1.1fr 1fr;margin-top:3mm;border:1px solid #cdd9d5;border-radius:6px;overflow:hidden}.ident>div{padding:5px 8px;border-right:1px solid #e3eae7}.ident>div:last-child{border-right:0}.ident small{display:block;color:#5b6e69;font-size:7px;margin-bottom:1px}.ident b{display:block;font-size:9.5px;line-height:1.3}.ident em{display:block;font-style:normal;color:#5b6e69;font-size:7.3px;margin-top:1px}"+
    ".sec-row{display:flex;justify-content:space-between;align-items:baseline;margin:3mm 0 1.5mm}.sec{margin:3mm 0 1.5mm;color:#0b5e4f;font-size:11.5px}.sec-row .sec{margin:0}.sec-sub{color:#5b6e69;font-size:7.5px}"+
    ".map-frame{position:relative;flex:1 1 auto;min-height:90mm;border:1.1px solid #1d2b29;padding:18px 20px;background:#fff}.main-map{width:100%;height:100%;background:#cfd8d4;border:1px solid rgba(29,43,41,.45)}"+
    ".edge{position:absolute;z-index:900;font:600 6px Arial,sans-serif;color:#111;white-space:nowrap;transform:translate(-50%,-50%)}.edge.left{transform:translate(-50%,-50%) rotate(-90deg)}.edge.right{transform:translate(-50%,-50%) rotate(90deg)}"+
    ".carto{position:absolute;z-index:940;right:30px;top:28px;width:118px;padding:5px 6px 6px;border:1px solid rgba(25,25,25,.4);border-radius:4px;background:rgba(255,255,255,.94);text-align:center}.compass span{display:block;font-size:9px;font-weight:800;line-height:10px}.compass img{display:block;width:34px;height:34px;margin:0 auto 1px}.scale-ratio{margin:0 0 3px;font-size:7.3px;font-weight:800}.scale-bar{display:flex;height:6px;margin:0 auto 10px;border:1px solid #111}.scale-bar i{height:100%;border-right:1px solid #111}.scale-bar i:nth-child(odd){background:#111}.scale-bar i:last-child{border-right:0}.scale-labels{position:relative;height:8px;margin:-9px auto 0;width:100%;font-size:5.8px}.scale-labels span{position:absolute;transform:translateX(-50%);white-space:nowrap}"+
    ".map-loc{position:absolute;z-index:940;left:30px;bottom:28px;color:#fff;font-size:9px;font-weight:800;line-height:1.35;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000}.map-loc span{display:block}.map-loc .sub{font-size:7.5px}"+
    ".map-legend{position:absolute;z-index:940;right:30px;bottom:28px;display:flex;align-items:center;gap:5px;padding:3px 7px;border-radius:4px;background:rgba(255,255,255,.94);font-size:7.5px;font-weight:700}.sw-poly{display:inline-block;width:16px;height:10px;border:2px solid #ff008c;border-radius:2px}"+
    ".panels{flex:0 0 auto;display:grid;grid-template-columns:1fr 1fr;gap:4mm}.panel{border:1px solid #cdd9d5;border-radius:6px;padding:5px 7px 6px;break-inside:avoid}.ph{display:flex;justify-content:space-between;align-items:center;gap:6px}.ph h3{margin:0;color:#0b4a40;font-size:9.5px}.legal{display:block;color:#5b6e69;font-size:6.8px;margin-top:1px}"+
    ".mini-frame{position:relative;height:58mm;margin-top:4px;border:1px solid #1d2b29}.mini-map{width:100%;height:100%;background:#cfd8d4}.mini-scale{position:absolute;z-index:900;right:4px;bottom:4px;padding:1px 5px;border-radius:3px;background:rgba(255,255,255,.92);font-size:6.5px;font-weight:700}"+
    ".pill{display:inline-block;padding:2px 7px;border-radius:20px;font-size:7.3px;font-weight:700;white-space:nowrap;border:1px solid}.pill.green{background:#e3f4e6;color:#1f6b2e;border-color:#b9e0c0}.pill.amber{background:#fff4dd;color:#8a5a00;border-color:#f3d79a}.pill.red{background:#ffeceb;color:#a1140a;border-color:#f4b8b2}.pill.grey{background:#f1f3f2;color:#55615e;border-color:#d4dad8}"+
    ".rt{width:100%;margin-top:4px;border-collapse:collapse;font-size:7.8px}.rt th{background:#0b4a40;color:#fff;text-align:left;font-weight:700;padding:3px 5px}.rt td{padding:3px 5px;border-bottom:1px solid #e0e8e5}.rt th:nth-child(n+2),.rt td:nth-child(n+2){text-align:right;white-space:nowrap}.rt .tot td{font-weight:700;color:#0b4a40}.sw{display:inline-block;width:9px;height:9px;margin-right:4px;border:1px solid #2b2b2b;border-radius:2px;vertical-align:-1px}"+
    ".none{margin:4px 0 0;color:#1f6b2e;font-size:7.8px}.note{margin:3px 0 0;color:#6d4a00;font-size:6.8px}"+
    ".box-note{flex:0 0 auto;margin-top:3mm;padding:5px 8px;border-left:4px solid #e0a800;background:#fffaf0;color:#5c4300;font-size:7.3px;line-height:1.45;border-radius:4px}"+
    ".leaflet-control-attribution{display:none}.screen-bar{display:none}"+
    "@media screen{html{background:#e9eeec}body{margin:0 auto;background:#fff;box-shadow:0 12px 40px rgba(0,0,0,.14)}.screen-bar{position:sticky;top:0;z-index:2000;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:#0b3b35;color:#fff;font-size:12px}.screen-bar button{height:32px;padding:0 14px;border:0;border-radius:8px;background:#fff;color:#0b4a40;font-weight:700;cursor:pointer}}"+
    "@media print{.screen-bar{display:none!important}}";

  document.addEventListener('click',function(event){
    var button=event.target.closest&&event.target.closest('[data-cetak-eksplor]');if(!button)return;
    event.preventDefault();
    if(window.sobatAkses)window.sobatAkses.minta('eksplor',function(){build();},{popup:true});else build();
  });
  window.sobatCetakEksplor=build;
})();
