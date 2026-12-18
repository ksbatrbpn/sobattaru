/* SOBAT TARU — Label panjang sisi poligon di peta.
 * - Bidang yang sedang dianalisis (digitasi, input koordinat, unggah SHP/KML, PDF KKPR, Explor Bidang):
 *   setiap sisi diberi label panjang (meter, proyeksi TM-3 seperti hitungan luas).
 * - Saat menggambar poligon / ukur jarak: label muncul per segmen dan ikut berubah tiap titik ditambah/dihapus.
 * - Label yang tidak muat (sisi terlalu pendek di layar) disembunyikan dan muncul lagi bila peta diperbesar.
 * Gaya: garis tepi merah, titik bulat di vertex, teks merah bergaris tepi putih mengikuti arah sisi.
 * Hanya tampilan peta; tidak ikut ke cetakan (cetak memakai peta tersendiri). */
(function(){
  'use strict';
  if(typeof window.L==='undefined'||!window.map)return;
  var map=window.map;
  var PANE='sobatSisiPane';
  if(!map.getPane(PANE)){var pane=map.createPane(PANE);pane.style.zIndex=640;pane.style.pointerEvents='none';}
  var MAX_LABELS=400;      // batas label per tampilan agar peta tetap ringan
  var MIN_PX=46;           // panjang sisi minimum di layar supaya label ditampilkan

  function tm3Length(a,b){
    // a,b: [lng,lat]. Memakai proyeksi TM-3 yang sama dengan perhitungan luas bila tersedia.
    try{
      if(typeof window.projectToTm3==='function'){
        var cm=Number(a[0])>=117?118.5:115.5,p=window.projectToTm3(a,cm),q=window.projectToTm3(b,cm);
        var d=Math.sqrt(Math.pow(p[0]-q[0],2)+Math.pow(p[1]-q[1],2));
        if(isFinite(d))return d;
      }
    }catch(_e){}
    return map.distance([a[1],a[0]],[b[1],b[0]]);
  }
  function fmt(m){
    if(m>=1000)return (m/1000).toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:3})+' km';
    return m.toLocaleString('id-ID',{minimumFractionDigits:2,maximumFractionDigits:2})+' m';
  }

  /* Kumpulan segmen: [{a:[lng,lat], b:[lng,lat], outward:+1/-1/0}] */
  function ringSegments(ring,out){
    if(!Array.isArray(ring)||ring.length<2)return;
    var pts=ring.slice();
    var first=pts[0],last=pts[pts.length-1];
    if(pts.length>2&&first[0]===last[0]&&first[1]===last[1])pts.pop();
    if(pts.length<2)return;
    // Arah putar ring (luas bertanda) menentukan sisi luar untuk menaruh label.
    var s=0;for(var i=0;i<pts.length;i++){var p=pts[i],q=pts[(i+1)%pts.length];s+=(q[0]-p[0])*(q[1]+p[1]);}
    var ccw=s<0;
    for(var j=0;j<pts.length;j++){
      var a=pts[j],b=pts[(j+1)%pts.length];
      if(a[0]===b[0]&&a[1]===b[1])continue;
      out.push({a:a,b:b,ccw:ccw});
    }
  }
  function geojsonSegments(geojson){
    var out=[];
    var visit=function(g){
      if(!g)return;
      if(g.type==='FeatureCollection'){(g.features||[]).forEach(visit);return;}
      if(g.type==='Feature'){visit(g.geometry);return;}
      if(g.type==='GeometryCollection'){(g.geometries||[]).forEach(visit);return;}
      if(g.type==='Polygon')(g.coordinates||[]).forEach(function(r){ringSegments(r,out);});
      else if(g.type==='MultiPolygon')(g.coordinates||[]).forEach(function(poly){(poly||[]).forEach(function(r){ringSegments(r,out);});});
    };
    visit(geojson);
    return out;
  }

  var group=L.layerGroup();
  // Garis tepi merah dan titik bulat di setiap vertex bidang (di atas gaya bidang bawaan).
  var RED='#e53935';
  var renderer=L.svg({pane:PANE,padding:.3});
  var shape=L.layerGroup();
  var MAX_VERTEX_DOTS=1500;
  function drawShape(geojson){
    shape.clearLayers();
    if(!geojson){if(map.hasLayer(shape))map.removeLayer(shape);return;}
    var rings=[];
    var visit=function(g){
      if(!g)return;
      if(g.type==='FeatureCollection'){(g.features||[]).forEach(visit);return;}
      if(g.type==='Feature'){visit(g.geometry);return;}
      if(g.type==='GeometryCollection'){(g.geometries||[]).forEach(visit);return;}
      if(g.type==='Polygon')(g.coordinates||[]).forEach(function(r){rings.push(r);});
      else if(g.type==='MultiPolygon')(g.coordinates||[]).forEach(function(poly){(poly||[]).forEach(function(r){rings.push(r);});});
    };
    visit(geojson);
    if(!rings.length){if(map.hasLayer(shape))map.removeLayer(shape);return;}
    var dots=0;
    rings.forEach(function(r){
      var ll=r.map(function(c){return [c[1],c[0]];});
      L.polyline(ll,{renderer:renderer,pane:PANE,interactive:false,color:RED,weight:2.5,opacity:1,lineJoin:'round'}).addTo(shape);
    });
    rings.forEach(function(r){
      var n=r.length;if(n>2&&r[0][0]===r[n-1][0]&&r[0][1]===r[n-1][1])n--;
      for(var i=0;i<n&&dots<MAX_VERTEX_DOTS;i++,dots++)L.circleMarker([r[i][1],r[i][0]],{renderer:renderer,pane:PANE,interactive:false,radius:3.6,color:'#ffffff',weight:1.5,fillColor:RED,fillOpacity:1}).addTo(shape);
    });
    if(!map.hasLayer(shape))shape.addTo(map);
  }
  var current=null; // {segments:[...], kind:'bidang'|'draw', closedOpen:bool}

  function build(){
    group.clearLayers();
    if(!current||!current.segments.length){if(map.hasLayer(group))map.removeLayer(group);return;}
    if(!map.hasLayer(group))group.addTo(map);
    var bounds=map.getBounds().pad(0.1),count=0;
    for(var i=0;i<current.segments.length&&count<MAX_LABELS;i++){
      var seg=current.segments[i];
      var A=L.latLng(seg.a[1],seg.a[0]),B=L.latLng(seg.b[1],seg.b[0]);
      var mid=L.latLng((A.lat+B.lat)/2,(A.lng+B.lng)/2);
      if(!bounds.contains(mid))continue;
      var pa=map.latLngToContainerPoint(A),pb=map.latLngToContainerPoint(B);
      var dx=pb.x-pa.x,dy=pb.y-pa.y,px=Math.sqrt(dx*dx+dy*dy);
      if(px<MIN_PX)continue;
      var len=seg.len!=null?seg.len:(seg.len=tm3Length(seg.a,seg.b));
      var text=fmt(len);
      if(px<text.length*6.6+14)continue;
      var angle=Math.atan2(dy,dx)*180/Math.PI;
      // Normal ke luar bidang: untuk ring berlawanan jarum jam (di layar, sumbu y terbalik) luar ada di kanan arah segmen.
      var nx=dy/px,ny=-dx/px;
      if(seg.ccw===false){nx=-nx;ny=-ny;}
      if(seg.ccw==null){nx=0;ny=0;}
      if(angle>90)angle-=180;else if(angle<-90)angle+=180;
      var off=seg.ccw==null?-9:10;
      var ox=Math.round(nx*off),oy=Math.round(ny*off);
      if(seg.ccw==null){ox=Math.round(Math.sin(angle*Math.PI/180)*9);oy=Math.round(-Math.cos(angle*Math.PI/180)*9);}
      var html='<span class="st-sisi-label'+(seg.closing?' closing':'')+'" style="transform:translate(-50%,-50%) translate('+ox+'px,'+oy+'px) rotate('+angle.toFixed(1)+'deg)">'+text+'</span>';
      L.marker(mid,{pane:PANE,interactive:false,keyboard:false,icon:L.divIcon({className:'st-sisi-icon',html:html,iconSize:[0,0]})}).addTo(group);
      count++;
    }
  }
  var pending=null;
  function schedule(){if(pending)return;pending=requestAnimationFrame(function(){pending=null;build();});}
  map.on('zoomend moveend resize',function(){if(current)schedule();});

  function showBidang(geojson){
    var segs=[];try{segs=geojsonSegments(geojson);}catch(_e){segs=[];}
    current=segs.length?{kind:'bidang',segments:segs,source:geojson}:null;
    drawShape(current?geojson:null);
    build();
  }
  function clear(kind){
    if(kind&&current&&current.kind!==kind)return;
    if(!current&&kind==='bidang'&&savedBidang){savedBidang=null;}
    current=null;drawShape(null);build();
  }
  var savedBidang=null;
  function showDraw(mode,latlngs){
    if(current&&current.kind==='bidang'){savedBidang=current;drawShape(null);}
    var pts=(latlngs||[]).map(function(p){return [Number(p.lng),Number(p.lat)];});
    var segs=[];
    for(var i=1;i<pts.length;i++)segs.push({a:pts[i-1],b:pts[i],ccw:null});
    if(mode==='area'&&pts.length>2)segs.push({a:pts[pts.length-1],b:pts[0],ccw:null,closing:true});
    current={kind:'draw',segments:segs};
    build();
  }

  window.sobatPanjangSisi={show:showBidang,clear:function(){clear();},segments:geojsonSegments,length:tm3Length};

  // Bidang hasil analisis.
  if(typeof window.runAnalysis==='function'){
    var previousRun=window.runAnalysis;
    window.runAnalysis=function(geojson){
      var out=previousRun.apply(this,arguments);
      try{showBidang(geojson);}catch(_e){}
      return out;
    };
  }
  // Bidang disingkirkan (tutup panel, hapus bidang, akhiri analisis, unggah ulang).
  if(typeof window.clearUploadedAnalysisPresentation==='function'){
    var previousClear=window.clearUploadedAnalysisPresentation;
    window.clearUploadedAnalysisPresentation=function(){
      var out=previousClear.apply(this,arguments);
      // presentUploadedAnalysis juga memanggil ini sebelum menampilkan bidang yang sama; label dipasang lagi oleh runAnalysis.
      clear('bidang');
      return out;
    };
  }
  // Analisis titik menggantikan tampilan bidang.
  if(typeof window.sobatRenderIdentification==='function'){
    var previousIdentify=window.sobatRenderIdentification;
    window.sobatRenderIdentification=function(){clear('bidang');savedBidang=null;return previousIdentify.apply(this,arguments);};
  }
  // Layer bidang dihapus dari peta: label ikut hilang.
  map.on('layerremove',function(e){
    if(!current||current.kind!=='bidang')return;
    if(e.layer&&(e.layer===window.uploadLayer||e.layer===group||e.layer===shape||shape.hasLayer(e.layer)||group.hasLayer(e.layer)))return;
    setTimeout(function(){
      if(!current||current.kind!=='bidang')return;
      if(!window.lastUploadedFeature)clear('bidang');
    },0);
  });

  // Gambar poligon / ukur jarak (sobat-ux.js mengirim titik setiap kali berubah).
  document.addEventListener('sobat:draw-points',function(e){
    var d=e.detail||{};showDraw(d.mode,d.points);
  });
  map.on('measurefinish',function(){
    if(current&&current.kind==='draw'){current=savedBidang;savedBidang=null;drawShape(current?current.source:null);build();}
  });
})();
