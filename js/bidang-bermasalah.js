/*
 * SOBAT TARU — tanda bidang bermasalah (sengketa, konflik, perkara, blokir, sita).
 *
 * Daftar bidang bermasalah disimpan di sheet "Bidang Bermasalah" pada file Google Sheet terpisah
 * (apps-script/akses-cetak.gs). Saat SHP bidang sedesa/sekecamatan diunggah (Eksplorasi Bidang),
 * modul ini mengirim kunci tiap bidang (5 digit terakhir NIB + desa + kecamatan) dan NIB lengkapnya ke
 * Apps Script; yang kembali hanya bidang yang tercatat.
 * Bidang yang cocok diwarnai merah, diberi label status, dan muncul peringatan di panel.
 *
 * Untuk semua akun yang sudah masuk dengan Google (izin "bermasalah"; profil Umum hanya menerima status,
 * keterangan hanya untuk pegawai). Pengguna yang belum masuk tidak menerima data ini. Saat keluar, semua tanda dihapus.
 *
 * API untuk modul lain (Peta Telaah, Peta Analisis):
 *   sobatBermasalah.info(feature)  → {nib,status,ket,desa,kecamatan} atau null
 *   sobatBermasalah.hits(geojson)  → daftar bidang bermasalah yang beririsan (≥ 1 m²) dengan geojson
 *   sobatBermasalah.teks(info)     → "Sengketa — keterangan"
 */
(function(){
  'use strict';

  var st={peta:new Map(),token:0,status:'',waktu:null,pesan:''};
  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function toast(t,d){if(window.sobatUx&&window.sobatUx.showToast)window.sobatUx.showToast(t,d);else if(window.brToast)window.brToast(t,d);}
  function akses(){return window.sobatAkses||null;}
  function explorer(){var e=window.sobatExplorer;return e&&e.features?e:null;}
  function fitur(){var e=explorer();return e?e.features():[];}
  function digit(v){
    if(typeof v==='number')return isFinite(v)?v.toFixed(0):'';
    return String(v==null?'':v).replace(/\D/g,'');
  }
  function nibOf(f){var e=explorer();return e?digit(e.value(f,'nib')):'';}
  // Kunci = 5 digit terakhir NIB + desa/kelurahan + kecamatan (sama dengan namaWilayah/kunciBidang di Apps Script).
  function wilayah(v){return String(v==null?'':v).toUpperCase().replace(/^\s*(KECAMATAN|KEC|DESA|DS|KELURAHAN|KEL)(\.|\s)+/,'').replace(/[^A-Z0-9]/g,'');}
  function kunciOf(f){
    var e=explorer(),d=nibOf(f);if(!e||!d)return '';
    var ds=wilayah(e.value(f,'village')),kc=wilayah(e.value(f,'district'));
    return ds&&kc?('00000'+d).slice(-5)+'|'+ds+'|'+kc:'';
  }
  function boleh(){var A=akses();return !!(A&&A.aktif()&&A.izin&&A.izin('bermasalah'));}
  function jam(d){try{return d.toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'});}catch(_e){return '';}}

  /* ---------- Gaya ---------- */
  var css=
    '.field-bm-tag{display:inline-block;margin-left:4px;padding:1px 6px;border-radius:6px;background:#d0021b;color:#fff;font-style:normal;font-size:10px;font-weight:800;letter-spacing:.02em;vertical-align:1px}'+
    '.bm-box{margin:8px 0;padding:9px 11px;border-radius:10px;font-size:12px;line-height:1.45}'+
    '.bm-box.info{border:1px dashed #c9dad5;background:#f7fbfa;color:#4b5f5a}'+
    '.bm-box.ok{border:1px solid #cfe6dc;background:#f1faf6;color:#0b6b4f}'+
    '.bm-box.warn{border:1px solid #f1b0b7;border-left:5px solid #d0021b;background:#fff1f2;color:#7a0c18}'+
    '.bm-box b.h{display:flex;align-items:center;gap:6px;font-size:12.5px;color:#b00020;margin-bottom:5px}'+
    '.bm-box .bm-list{display:flex;flex-direction:column;gap:4px;max-height:210px;overflow:auto}'+
    '.bm-box .bm-item{display:block;width:100%;padding:6px 8px;border:1px solid #f3c4ca;border-radius:8px;background:#fff;color:#4a0a12;text-align:left;font:inherit;font-size:11.5px;cursor:pointer}'+
    '.bm-box .bm-item:hover{background:#ffe3e6}.bm-box .bm-item b{color:#b00020}.bm-box .bm-item small{display:block;color:#7a4a50}'+
    '.bm-box .bm-link{border:0;background:none;padding:0;color:#0b6b8f;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer}'+
    '.st-card.bm-card{border-left:5px solid #d0021b;background:#fff1f2;box-shadow:0 0 0 1px #f1b0b7}'+
    '.st-card.bm-card .st-card-title{display:flex;align-items:center;gap:7px;color:#b00020;font-weight:800}'+
    '.st-card.bm-card p{margin:3px 0;font-size:12px;line-height:1.45;color:#4a0a12}'+
    '.st-card.bm-card .bm-note{font-size:11px;color:#7a4a50}';
  var gaya=document.createElement('style');gaya.textContent=css;document.head.appendChild(gaya);

  /* ---------- Kotak status di panel Eksplorasi Bidang ---------- */
  function kotak(){
    var box=$('bmNotice');if(box)return box;
    var anchor=$('fieldExplorerNotice');if(!anchor)return null;
    box=document.createElement('div');box.id='bmNotice';box.setAttribute('aria-live','polite');
    anchor.parentNode.insertBefore(box,anchor.nextSibling);
    box.addEventListener('click',function(ev){
      var it=ev.target.closest&&ev.target.closest('[data-bm-index]');
      if(it){pilih(Number(it.getAttribute('data-bm-index')));return;}
      var a=ev.target.closest&&ev.target.closest('[data-bm-aksi]');if(!a)return;
      var k=a.getAttribute('data-bm-aksi');
      if(k==='masuk'){var A=akses();if(A)A.bukaAkun();}
      else if(k==='ulang')cek(true);
    });
    return box;
  }
  function tulis(cls,html){
    var box=kotak();if(!box)return;
    if(!cls){box.className='';box.innerHTML='';return;}
    box.className='bm-box '+cls;box.innerHTML=html;
  }
  function render(){
    var list=fitur();
    if(!list.length){tulis('');return;}
    var A=akses();
    if(!A||!A.aktif()){tulis('');return;}
    if(!A.sudahMasuk()){tulis('info','<i class="fas fa-user-lock" aria-hidden="true"></i> <button type="button" class="bm-link" data-bm-aksi="masuk">Masuk dengan Google</button> untuk menampilkan tanda bidang bermasalah (sengketa/perkara/blokir).');return;}
    if(!boleh()){tulis('');return;}
    if(st.status==='tanpa-nib'){tulis('info','Kolom NIB, desa, atau kecamatan tidak ditemukan di SHP ini, sehingga bidang bermasalah tidak dapat diperiksa. Atur kolomnya di <b>Pemetaan atribut</b>.');return;}
    if(st.status==='memeriksa'){tulis('info','<i class="fas fa-circle-notch fa-spin" aria-hidden="true"></i> Memeriksa daftar bidang bermasalah…');return;}
    if(st.status==='gagal'){tulis('info','<i class="fas fa-exclamation-triangle" aria-hidden="true"></i> '+esc(st.pesan||'Daftar bidang bermasalah belum dapat diperiksa.')+' <button type="button" class="bm-link" data-bm-aksi="ulang">Coba lagi</button>');return;}
    if(st.status!=='selesai'){tulis('');return;}
    var hit=[];list.forEach(function(f,i){if(f.__bermasalah)hit.push({f:f,i:i});});
    if(!hit.length){tulis('ok','<i class="fas fa-check-circle" aria-hidden="true"></i> Tidak ada bidang bermasalah di SHP ini menurut register Kantah'+(st.waktu?' (diperiksa '+esc(jam(st.waktu))+')':'')+'.');return;}
    var e=explorer();
    tulis('warn','<b class="h"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i>'+hit.length.toLocaleString('id-ID')+' bidang bermasalah di SHP ini</b>'+
      '<div class="bm-list">'+hit.slice(0,100).map(function(x){var b=x.f.__bermasalah,desa=e?String(e.value(x.f,'village')||'').trim():'';
        return '<button type="button" class="bm-item" data-bm-index="'+x.i+'"><b>'+esc(b.status||'Bermasalah')+'</b> • NIB '+esc(b.nib)+(desa||b.desa?' • '+esc(desa||b.desa):'')+(b.ket?'<small>'+esc(b.ket)+'</small>':'')+'</button>';}).join('')+'</div>'+
      (hit.length>100?'<p style="margin:5px 0 0">Menampilkan 100 bidang pertama.</p>':'')+
      '<p style="margin:6px 0 0;font-size:11px">Bidang ditandai merah di peta. Sumber: register bidang bermasalah Kantor Pertanahan; konfirmasi ke Kantah untuk keterangan lengkap.</p>');
  }
  function pilih(i){
    var e=explorer(),f=fitur()[i];if(!e||!f)return;
    e.select(i);
    try{var b=L.geoJSON(f).getBounds();if(b.isValid()&&window.map)window.map.fitBounds(b,{padding:[40,40],maxZoom:18});}catch(_e){}
  }

  /* ---------- Pemeriksaan ke Apps Script ---------- */
  function bersihkan(){
    var ada=false;
    fitur().forEach(function(f){if(f.__bermasalah){delete f.__bermasalah;ada=true;}});
    st.peta=new Map();
    var e=explorer();if(ada&&e&&e.restyle)e.restyle();
    bersihkanKartu();
  }
  function bersihkanKartu(){document.querySelectorAll('.bm-card').forEach(function(c){c.remove();});}
  function terapkan(daftar){
    var peta=new Map(),perKunci=new Map(),perNib=new Map();
    (daftar||[]).forEach(function(r){
      if(!r)return;var info={nib:'',status:String(r.status||'Bermasalah'),ket:String(r.ket||''),desa:String(r.desa||''),kecamatan:String(r.kecamatan||'')};
      if(r.kunci)perKunci.set(String(r.kunci),info);
      var d=digit(r.nib);if(d)perNib.set(d,info);
    });
    var n=0;
    fitur().forEach(function(f){
      var d=nibOf(f),k=kunciOf(f),src=(k&&perKunci.get(k))||(d&&perNib.get(d));
      if(src){var info=Object.assign({},src,{nib:d});f.__bermasalah=info;peta.set(d||k,info);n++;}else delete f.__bermasalah;
    });
    st.peta=peta;
    var e=explorer();if(e&&e.restyle)e.restyle();
    return n;
  }
  function cek(manual){
    var token=++st.token,list=fitur(),A=akses();
    if(!list.length||!A||!A.aktif()){st.status='';bersihkan();render();return;}
    if(!boleh()){st.status='';bersihkan();render();return;}
    var nibs={},kunci={};
    list.forEach(function(f){var d=nibOf(f),k=kunciOf(f);if(d.length>=10)nibs[d]=1;if(k)kunci[k]=1;});
    var daftarNib=Object.keys(nibs),daftarKunci=Object.keys(kunci);
    if(!daftarNib.length&&!daftarKunci.length){st.status='tanpa-nib';bersihkan();render();return;}
    st.status='memeriksa';render();
    A.kirim({aksi:'bermasalah',kunci:daftarKunci,nib:daftarNib}).then(function(j){
      if(token!==st.token)return;
      if(!j||!j.ok){
        st.status='gagal';
        st.pesan=j&&/aksi tidak dikenal/i.test(j.pesan||'')?'Fitur bidang bermasalah belum aktif di Apps Script (perlu deployment versi baru).':j&&j.ditolak?(j.pesan||'Profil ini tidak dapat melihat bidang bermasalah.'):((j&&j.pesan)||'Daftar bidang bermasalah belum dapat diperiksa.');
        if(j&&j.ditolak){st.status='';bersihkan();}
        render();return;
      }
      if(!boleh()){st.status='';bersihkan();render();return;}
      var n=terapkan(j.daftar);st.status='selesai';st.waktu=new Date();render();
      if(n)toast('Perhatian: '+n.toLocaleString('id-ID')+' bidang di SHP ini tercatat bermasalah dan ditandai merah.',6000);
      else if(manual)toast('Tidak ada bidang bermasalah di SHP ini.',3000);
      segarkanKartu();
    }).catch(function(){
      if(token!==st.token)return;
      st.status='gagal';st.pesan='Koneksi ke Google Sheet gagal.';render();
    });
  }

  /* ---------- Kartu peringatan di panel hasil analisis ---------- */
  function polys(geojson){
    var out=[];if(!geojson)return out;
    (geojson.type==='FeatureCollection'?geojson.features:[geojson]).forEach(function(f){if(f&&f.geometry&&/Polygon/.test(f.geometry.type))out.push(f);});
    return out;
  }
  function kotakBatas(f){if(f.__bmBox)return f.__bmBox;try{f.__bmBox=turf.bbox(f);}catch(_e){f.__bmBox=[0,0,0,0];}return f.__bmBox;}
  function hits(geojson){
    if(!boleh())return [];
    var subj=polys(geojson),bm=fitur().filter(function(f){return f.__bermasalah;}),out=[];
    if(!subj.length||!bm.length)return out;
    bm.forEach(function(o){
      if(subj.indexOf(o)>=0)return;
      var b=kotakBatas(o),area=0;
      subj.forEach(function(f){
        var a=turf.bbox(f);if(a[0]>b[2]||a[2]<b[0]||a[1]>b[3]||a[3]<b[1])return;
        try{var x=turf.intersect(f,o);if(x)area+=turf.area(x);}catch(_e){}
      });
      if(area>=1)out.push(Object.assign({area:area},o.__bermasalah));
    });
    return out.sort(function(a,b){return b.area-a.area;});
  }
  function info(f){return boleh()&&f&&f.__bermasalah?f.__bermasalah:null;}
  function teks(i){return i?(i.status||'Bermasalah')+(i.ket?' — '+i.ket:''):'';}
  function num(n){return Math.round(n).toLocaleString('id-ID');}

  var terakhir=null;
  function kartu(detail){
    var body=detail&&detail.body,model=detail&&detail.model;if(!body)return;
    var old=body.querySelector('.bm-card');if(old)old.remove();
    if(!boleh()||!model||model.mode!=='polygon'||!st.peta.size)return;
    var subj=polys(model.geojson),diri=subj.map(info).filter(Boolean)[0],lain=hits(model.geojson),html='';
    if(diri){
      html='<div class="st-card-title"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i>Bidang tercatat bermasalah</div>'+
        '<p><b>'+esc(diri.status||'Bermasalah')+'</b> • NIB '+esc(diri.nib)+'</p>'+(diri.ket?'<p>'+esc(diri.ket)+'</p>':'')+
        (lain.length?'<p>Juga bertampalan dengan '+lain.length+' bidang bermasalah lain: '+esc(lain.slice(0,5).map(function(x){return 'NIB '+x.nib+' ('+x.status+')';}).join(', '))+'.</p>':'');
    }else if(lain.length){
      html='<div class="st-card-title"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i>Bertampalan dengan bidang bermasalah</div>'+
        lain.slice(0,8).map(function(x){return '<p><b>'+esc(x.status)+'</b> • NIB '+esc(x.nib)+' • irisan ± '+num(x.area)+' m²'+(x.ket?'<br>'+esc(x.ket):'')+'</p>';}).join('')+
        (lain.length>8?'<p>dan '+(lain.length-8)+' bidang lainnya.</p>':'');
    }
    if(!html)return;
    var card=document.createElement('div');card.className='st-card bm-card';card.setAttribute('role','alert');
    card.innerHTML=html+'<p class="bm-note">Sumber: register bidang bermasalah Kantor Pertanahan. Konfirmasi ke Kantor Pertanahan sebelum melakukan transaksi atau memproses permohonan.</p>';
    body.insertBefore(card,body.firstChild);
  }
  function segarkanKartu(){if(terakhir&&document.body.contains(terakhir.body))kartu(terakhir);}
  document.addEventListener('sobat:analysis-rendered',function(ev){
    // Panel hasil (stResultBody) dan panel bidang Eksplorasi (analysisContent).
    var d=ev.detail||{};if(d.body&&d.body.id!=='stResultBody'&&d.body.id!=='analysisContent')return;
    terakhir=d;setTimeout(function(){kartu(d);},0);
  });

  /* ---------- Pemicu ---------- */
  document.addEventListener('sobat:explorer-loaded',function(){cek(false);});
  document.addEventListener('sobat:akses',function(){
    if(!boleh()){st.token++;st.status='';bersihkan();render();return;}
    if(fitur().length)cek(false);
  });
  document.addEventListener('sobat:explorer-select',function(ev){
    var f=ev.detail&&ev.detail.feature,i=info(f);
    if(i)toast('Perhatian: NIB '+i.nib+' tercatat '+(i.status||'bermasalah').toLowerCase()+(i.ket?' — '+i.ket:'')+'.',6500);
  });

  window.sobatBermasalah={aktif:function(){return boleh()&&st.peta.size>0;},info:info,hits:hits,teks:teks,periksa:function(){cek(true);}};
})();
