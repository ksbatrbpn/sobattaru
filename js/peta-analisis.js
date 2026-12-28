/*
 * SOBAT TARU — Peta Analisis Penatagunaan Tanah otomatis, dari panel analisis bidang (tombol Cetak Peta Analisis).
 * Alur: unggah SHP poligon sedesa → klik satu bidang → panel analisis → Cetak Peta Analisis.
 * Tata letak mengikuti dokumen "Peta Analisa Penatagunaan Tanah" Kantor Pertanahan Kab. Sumbawa Barat (A4 tegak):
 *   baris pemohon + luas → blok judul (tema, lokasi, tahun, nomor, tanggal) → peta citra dengan tapak kavling,
 *   label "L = ± … m2", jalan/sungai, arah utara, skala, grid UTM → KET (Tersedia/Tidak Tersedia/Jalan/Sungai),
 *   tabel isian (SHM/Nibel, penggunaan, arahan fungsi kawasan, fasum jalan, LSD, jumlah kavling), catatan,
 *   peta lokasi bidang dimohonkan (inset) → I. Pertimbangan aspek penataan dan pemberdayaan, II. Kesimpulan →
 *   tanggal, dianalisis/diperiksa oleh, dan blok tanda tangan.
 * Sumber bidang: bidang yang sedang dianalisis (poligon sedesa terpilih, atau bidang digitasi/unggah), bisa diganti
 * lewat NIB, atau berkas rencana kavling (SHP .zip / KML / GeoJSON). Bidang bisa dibagi otomatis menjadi N kavling sama luas.
 * Setiap kavling dipotong dengan faktor pembatas (LSD, kawasan hutan, PIPPIB, sempadan, opsional LP2B dan KP2B): bagian
 * yang beririsan menjadi "Tidak Tersedia" (arsir biru). Isian dan teks pertimbangan/kesimpulan disusun otomatis
 * dari mesin analisis SOBAT TARU dan tetap bisa disunting sebelum dicetak.
 */
(function(){
  'use strict';
  if(!window.L||!window.map)return;

  function $(id){return document.getElementById(id);}
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function ux(){return window.sobatUx||{};}
  // Pesan juga ditampilkan di bilah potong (Langkah 1) agar tidak terlewat.
  function toast(text,ms){try{var cm=document.getElementById('paCutMsg');if(cm&&st.open&&st.step==='cut'){cm.textContent=text;cm.className=/harus|belum|tidak|gagal|isi /i.test(text)?'err':'ok';}}catch(_e){}var u=ux();if(u.showToast)u.showToast(text,ms);else if(window.sobatTools&&window.sobatTools.notify)window.sobatTools.notify(text);}
  // Luas peta hitungan SOBAT TARU (TM-3), tanpa penyesuaian acuan luas.
  function rawArea(g){var u=ux();try{return u.areaOf?u.areaOf(g):turf.area(g);}catch(_e){return 0;}}
  // Semua luas di dialog dan cetakan memakai acuan luas terpilih (lihat js/luas-acuan.js).
  function areaOf(g){return rawArea(g)*(st&&st.scale||1);}
  function num(v){return Math.round(Number(v)||0).toLocaleString('id-ID');}
  function boxesOverlap(a,b){return !(a[0]>b[2]||a[2]<b[0]||a[1]>b[3]||a[3]<b[1]);}
  function boxOf(f){if(!f.__paBox){try{f.__paBox=turf.bbox(f);}catch(_e){f.__paBox=[0,0,0,0];}}return f.__paBox;}
  function fmtNip(v){var d=String(v||'').replace(/\s+/g,'');return /^\d{18}$/.test(d)?d.slice(0,8)+' '+d.slice(8,14)+' '+d.slice(14,15)+' '+d.slice(15):String(v||'').trim();}
  function fileToken(v){return String(v||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,40);}
  function joinDan(a){return a.length>1?a.slice(0,-1).join(', ')+' dan '+a[a.length-1]:a.join('');}
  function titleCase(s){s=String(s||'').trim();return s===s.toUpperCase()?s.toLowerCase().replace(/(^|[\s\-\/(])([a-z])/g,function(_m,a,b){return a+b.toUpperCase();}):s;}
  var BULAN=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  // Tanggal pembuatan peta, format Indonesia (mis. 2 Desember 2026); tetap bisa diubah pengguna.
  function tanggalHariIni(){var d=new Date();return d.getDate()+' '+BULAN[d.getMonth()]+' '+d.getFullYear();}

  var PREF_KEY='sobatTaruPetaAnalisis';
  function prefs(){try{return JSON.parse(localStorage.getItem(PREF_KEY)||'{}')||{};}catch(_e){return {};}}
  function savePrefs(p){try{localStorage.setItem(PREF_KEY,JSON.stringify(p));}catch(_e){}}

  var BASES=[
    {name:'Google Satellite',url:'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',max:20},
    {name:'Google Hybrid',url:'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',max:20},
    {name:'OpenStreetMap',url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',max:19}
  ];
  // Sumber arahan fungsi kawasan dan dasar validasinya (teks dasar hukum mengikuti dokumen contoh Kantah KSB).
  var POLA=[
    {id:'rdtr-maluk',label:'RDTR Sekitar Kawasan Industri Maluk',legal:'Peraturan Bupati Sumbawa Barat Nomor 4 Tahun 2023 tentang Rencana Detail Tata Ruang Kawasan Industri Maluk'},
    {id:'rdtr-taliwang',label:'RDTR Perkotaan Taliwang',legal:'Peraturan Daerah Kabupaten Sumbawa Barat Nomor 12 Tahun 2016 tentang Rencana Detail Tata Ruang Kawasan Perkotaan Taliwang'},
    {id:'rtrw',label:'RTRW Kabupaten Sumbawa Barat',legal:'Peraturan Daerah Kabupaten Sumbawa Barat Nomor 11 Tahun 2020 tentang Rencana Tata Ruang Wilayah Kabupaten Sumbawa Barat Tahun 2020-2040'},
    {id:'rtrw-provinsi',label:'RTRW Provinsi NTB',legal:'Peraturan Daerah Provinsi Nusa Tenggara Barat Nomor 5 Tahun 2024 tentang Rencana Tata Ruang Wilayah Provinsi Nusa Tenggara Barat Tahun 2024-2044'}
  ];
  var LSD_LEGAL='Keputusan Menteri ATR/BPN Nomor 1589/SK-HK.02.01/XII/2021 tentang Penetapan Lahan Sawah yang Dilindungi';
  // Faktor yang membuat bagian kavling "Tidak Tersedia".
  var FACTORS=[
    {id:'lsd',label:'Lahan Sawah yang Dilindungi (LSD)',short:'LSD',layer:'layer_LSD_Kabupaten_Sumbawa_Barat_4',on:true},
    {id:'sigap',label:'Kawasan Hutan (SIGAP)',short:'kawasan hutan',on:true},
    {id:'pippib',label:'PIPPIB 2025',short:'PIPPIB',layer:'layer_PIPPIB2025',on:true},
    {id:'sempadan-sungai',label:'Sempadan Sungai (RTRW)',short:'sempadan sungai',layer:'layer_SempadanSungaiRTRW',on:true},
    {id:'sempadan-pantai',label:'Sempadan Pantai (RTRW)',short:'sempadan pantai',layer:'layer_SempadanPantaiRTRW',on:true},
    {id:'rdtr-jalan',label:'Rencana Badan Jalan (RDTR)',short:'rencana badan jalan (RDTR)',on:true},
    {id:'lp2b',label:'LP2B Hasil Verifikasi Usulan 2026 (belum penetapan)',short:'LP2B',layer:'layer_LP2BSUMBAWABARAT_5',on:false},
    {id:'kp2b',label:'KP2B Provinsi NTB (Kawasan Pertanian Pangan Berkelanjutan)',short:'KP2B',layer:'layer_KP2B_Sumbawa_Barat_8',on:false}
  ];
  var PAPERS={
    A4:{w:210,h:297,label:'A4 tegak (210 × 297 mm)'},
    F4:{w:215,h:330,label:'F4 / Folio tegak (215 × 330 mm)'},
    A3:{w:297,h:420,label:'A3 tegak (297 × 420 mm)'}
  };
  var SCALES=[250,500,750,1000,1250,1500,2000,2500,3000,4000,5000,7500,10000,15000,20000,25000];
  var TEMA=['Ketersediaan Tanah untuk Tapak Kavling','Ketersediaan Tanah untuk Pemecahan Bidang','Kesesuaian Penggunaan dan Pemanfaatan Tanah','Ketersediaan Tanah untuk Perumahan'];
  var GUNA=['Tanah Pertanian','Sawah','Tegalan/Ladang','Kebun Campuran','Perkebunan','Permukiman','Tanah Kosong','Perdagangan dan Jasa'];
  // Nama bawaan sesuai dokumen contoh; bisa diubah dan diingat di perangkat.
  var DEF={analis:'Predi Frandana, S.T',pemeriksa:'Muhamad Tri Hardian Sakti, S.P.W.K',an:'A.n Kepala Kantor Pertanahan',jabatan:'Kepala Seksi Penataan dan Pemberdayaan',kantor:'Kantor Pertanahan Kabupaten Sumbawa Barat',pejabat:'Muhamad Tri Hardian Sakti, S.P.W.K',nip:'19970929 202012 1 012'};
  var CATATAN='Tapak Kavling ini bukan merupakan Izin Perubahan Penggunaan Tanah';
  var FIXED_PERT=['Rencana pemecahan bidang tidak mengubah penggunaan tanah','Rencana Pemecahan bidang tidak menutup akses bidang tanah lainnya'];
  var FIXED_KES=['Setiap perubahan penggunaan tanah wajib memperoleh ijin sesuai dengan ketentuan perundang-undangan yang berlaku','Apabila keterangan-keterangan sebagaimana tersebut di atas tidak benar, maka persetujuan ini batal dengan sendirinya dengan tidak mengurangi kemungkinan dilakukan tuntutan pidana terhadap pemohon'];
  var MM=96/25.4,RED='#ff1a1a';

  // Tata letak halaman (mm) — proporsi dari dokumen contoh A4; huruf dan blok diskalakan terhadap lebar kertas.
  function layoutFor(paperId){
    var P=PAPERS[paperId]||PAPERS.A4,k=P.w/210,pad=6*k,W=P.w-2*pad,H=P.h-2*pad;
    var head=10*k,title=31*k,mid=108*k,gap=4*k,foot=38*k,mapH=H-head-title-mid-gap-foot;
    return {pw:P.w,ph:P.h,k:k,pad:pad,W:W,H:H,head:head,title:title,mapW:W,mapH:mapH,mid:mid,gap:gap,foot:foot,left:89*k};
  }

  /* ---------- Dialog ---------- */
  var style=document.createElement('style');
  style.textContent=
    '.pa-kav{width:100%;border-collapse:collapse;font-size:11.5px;background:#fff;border:1px solid #dbe7e3;border-radius:8px;overflow:hidden}.pa-kav th{background:#f1f7f5;color:#0b4f44;text-align:left;padding:5px 6px;font-size:10.5px}.pa-kav td{padding:4px 6px;border-top:1px solid #eef3f1;vertical-align:middle}.pa-kav td.n{text-align:right;white-space:nowrap}.pa-kav select{width:100%;padding:3px 4px;border:1px solid #c9d8d4;border-radius:6px;font:inherit;font-size:11px;background:#fff}'+
    '.pa-st{display:inline-block;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:800;white-space:nowrap}.pa-st.ok{background:#e3f6ec;color:#11683f}.pa-st.part{background:#fff4dc;color:#8a5300}.pa-st.no{background:#fde8e8;color:#b42318}.pa-st.na{background:#eef1f3;color:#4b5d66}'+
    '.pa-split{display:grid;grid-template-columns:70px 1fr auto;gap:6px;align-items:end;margin:8px 0 6px}.pa-split label{margin:0!important}'+
    '.pa-empty{padding:10px;border:1px dashed #b9cdc7;border-radius:9px;background:#fff;color:#41544f;font-size:12px;line-height:1.5}'+
    '.pa-kavwrap{max-height:210px;overflow:auto;border-radius:8px}'+
    '.pa-lbl{background:none;border:0}.pa-lbl span{position:absolute;left:0;top:0;transform:translate(-50%,-50%);color:#ffe600;font:700 11px/1.15 Arial,sans-serif;white-space:nowrap;text-align:center;-webkit-text-stroke:2.4px rgba(0,0,0,.55);paint-order:stroke fill;pointer-events:none}'+
    '.pa-legend i.ln{height:0;border-top:2px solid;width:18px;vertical-align:3px}'+
    '.pa-ta-sm{min-height:86px!important}'+
    '.st-toast,.tool-toast{z-index:30100!important}#petaAnalisisModal.pa-cutting .pt-badge{display:none}.pa-cutbar{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:6px 8px;border-radius:10px;background:#fff;border:1px solid #f3d39a;font-size:11.5px;color:#1d2b29}.pa-cutbar #paCutMsg{text-align:center;font-weight:700}.pa-cutbar #paCutMsg.ok{color:#11683f}.pa-cutbar #paCutMsg.err{color:#b42318}.pa-cutbar button{padding:5px 9px;border:1px solid #c9dad5;border-radius:7px;background:#fff;color:#0b4f44;font-size:11.5px;font-weight:800;cursor:pointer}.pa-cutbar button.primary{background:#b42318;border-color:#b42318;color:#fff}.pa-cutbar button:disabled{opacity:.45;cursor:default}'+
    '#petaAnalisisModal.pa-cutting .pt-map{cursor:crosshair}#petaAnalisisModal.pa-cutting .pa-later{display:none}#petaAnalisisModal:not(.pa-cutting) .pa-cut-only{display:none}#petaAnalisisModal.pa-cutting .pa-done-only{display:none}'+
    '.pa-modes{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;border:1px solid #c9dad5;border-radius:8px;overflow:hidden}.pa-cutbar .pa-modes button{border:0;border-radius:0;padding:6px 4px;font-size:11px}.pa-cutbar .pa-modes button.on{background:#0b4f44;color:#fff}'+
    '.pa-cutopt{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-end}.pa-cutopt label{display:flex;flex-direction:column;gap:2px;flex:1 1 120px;margin:0!important;font-size:10.5px;font-weight:700;color:#41544f}.pa-cutopt input,.pa-cutopt select{padding:5px 6px;border:1px solid #c9d8d4;border-radius:6px;font:inherit;font-size:12px;font-weight:400}.pa-cutopt[hidden]{display:none}'+
    '.pa-drawbar{display:none}#petaAnalisisModal.pa-drawing .pa-drawbar{display:flex}#petaAnalisisModal.pa-drawing #paCutBar{display:none!important}.pa-drawbar #paDrawMsg{text-align:center;font-weight:700}'+
    '.pa-drawbar .pa-modes i.ln,.pa-ul i.ln{display:inline-block;width:16px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}.pa-wrow{display:flex;align-items:center;justify-content:center;gap:8px;font-size:11.5px;font-weight:700}.pa-wrow b{min-width:28px;text-align:center}'+
    '#petaAnalisisModal .pt-zoom .pa-draw-btn{font-size:13px}#petaAnalisisModal .pt-zoom .pa-draw-btn.on{background:#0b4f44;color:#fff;border-color:#0b4f44}'+
    '.pa-ul{display:flex;align-items:center;gap:6px;padding:5px 0;border-bottom:1px solid #e3ece9;font-size:12px}.pa-ul select{flex:1 1 auto;padding:3px 4px;border:1px solid #c9d8d4;border-radius:6px;font:inherit}.pa-ul button{padding:2px 8px;border:1px solid #c9dad5;border-radius:6px;background:#fff;color:#0b4f44;font-weight:800;cursor:pointer}.pa-ul b{min-width:26px;text-align:center}'+
    '.pa-cutbtns{display:flex;flex-wrap:wrap;justify-content:center;gap:5px}'+
    '.pa-editbar{display:none}#petaAnalisisModal.pa-editing .pa-editbar{display:flex}#petaAnalisisModal.pa-editing #paCutBar,#petaAnalisisModal.pa-editing #paDrawBar{display:none!important}#petaAnalisisModal.pa-editing .pt-map{cursor:default}.pa-editbar #paEditMsg{text-align:center;font-weight:700}'+
    '.pa-vx{box-sizing:border-box;border-radius:50%;background:#fff;border:2px solid #0b4f44;box-shadow:0 0 0 1px rgba(0,0,0,.35)}.pa-vx.sel{background:#ffe600;border-color:#000}.pa-vx.mid{background:rgba(255,255,255,.55);border:1.5px dashed #0b4f44;box-shadow:none}'+
    '.pa-ul.sel{background:#fffbe0}.pa-ul small{color:#5b6e69;font-size:10px;white-space:nowrap}'+
    '.pa-kav small{display:block;color:#5b6e69;font-size:10px;font-weight:400}.pa-kav small.off{color:#b42318}'+
    '.pa-step{display:flex;gap:8px;align-items:flex-start;margin:0 0 9px;padding:8px 10px;border-radius:9px;background:#fff7e6;border:1px solid #f3d39a;font-size:12px;line-height:1.45;color:#5c3b00}.pa-step b{color:#7a4a00}'+
    '.pa-next{display:flex;width:100%;justify-content:center;margin-top:10px}'+
    'body.pa-open .field-explorer-toggle{visibility:hidden}'+
    '@media(max-width:820px){#petaAnalisisModal .pt-body{grid-template-rows:auto minmax(0,1fr)}#petaAnalisisModal .pt-frame-wrap{flex:0 0 auto}#petaAnalisisModal .pt-hint{display:none}#petaAnalisisModal .pt-preview{padding:8px 10px}#petaAnalisisModal .pt-head p{display:none}}';
  document.head.appendChild(style);

  var shell=document.createElement('div');
  shell.className='pt-shell';shell.id='petaAnalisisModal';shell.setAttribute('aria-hidden','true');
  shell.innerHTML=
    '<section class="pt-dialog" role="dialog" aria-modal="true" aria-labelledby="paTitle">'+
      '<header class="pt-head"><div><h2 id="paTitle">Peta Analisis Penatagunaan Tanah</h2><p>Langkah 1: pecah bidang menjadi kavling dengan garis potong, lalu Selesai. Langkah 2: periksa isian yang disusun otomatis, lalu cetak. Pada langkah 2, geser pratinjau untuk mengatur posisi; +/− atau pilihan skala mengatur skala cetak.</p></div><button class="pt-close" type="button" data-pa-close aria-label="Tutup">×</button></header>'+
      '<div class="pt-body">'+
        '<div class="pt-preview">'+
          '<div class="pt-frame-wrap" id="paFrameWrap"><div class="pt-frame" id="paFrame"><div id="paMap" class="pt-map"></div><div class="pt-badge" id="paBadge">Skala 1 : 1.500</div><div class="pt-zoom"><button type="button" data-pa-zoom="1" aria-label="Perbesar (skala lebih detail)">+</button><button type="button" data-pa-zoom="-1" aria-label="Perkecil">−</button><button type="button" id="paDrawBtn" class="pa-draw-btn" title="Gambar garis jalan/sungai (di luar bidang)" aria-label="Gambar garis jalan atau sungai"><i class="fas fa-pencil-alt" aria-hidden="true"></i></button><button type="button" id="paEditBtn" class="pa-draw-btn" title="Perbaiki titik (vertex) garis jalan/sungai" aria-label="Perbaiki titik garis jalan atau sungai"><i class="fas fa-project-diagram" aria-hidden="true"></i></button></div></div></div>'+
          '<div class="pa-cutbar pa-drawbar" id="paDrawBar">'+
            '<div class="pa-modes"><button type="button" class="on" data-pa-ltype="jalan"><i class="ln" style="background:#ff1a1a"></i>Jalan</button><button type="button" data-pa-ltype="sungai"><i class="ln" style="background:#18d6e0"></i>Sungai</button></div>'+
            '<div class="pa-wrow">Tebal garis <button type="button" data-pa-dw="-1" aria-label="Perkecil">−</button><b id="paDrawW">1,8</b><button type="button" data-pa-dw="1" aria-label="Perbesar">+</button></div>'+
            '<span id="paDrawMsg">Ketuk peta untuk menggambar garis jalan/sungai. Garis ini hanya tampilan dan tidak memotong bidang.</span>'+
            '<div class="pa-cutbtns"><button type="button" id="paDrawUndo">Hapus titik</button><button type="button" class="primary" id="paDrawDone"><i class="fas fa-check" aria-hidden="true"></i> Selesai garis</button><button type="button" id="paDrawCancel">Batal</button></div>'+
          '</div>'+
          '<div class="pa-cutbar pa-editbar" id="paEditBar">'+
            '<span id="paEditMsg">Ketuk garis jalan/sungai yang ingin diperbaiki.</span>'+
            '<div class="pa-cutbtns"><button type="button" id="paEditDelPt">Hapus titik</button><button type="button" id="paEditDelLine">Hapus garis</button><button type="button" class="primary" id="paEditDone"><i class="fas fa-check" aria-hidden="true"></i> Selesai perbaiki</button></div>'+
          '</div>'+
          '<div class="pa-cutbar pa-cut-only" id="paCutBar">'+
            '<div class="pa-modes"><button type="button" class="on" data-pa-cutmode="free">Potong bebas</button><button type="button" data-pa-cutmode="target">Luas target</button><button type="button" data-pa-cutmode="strip">Jalan di area Kavling</button></div>'+
            '<div class="pa-cutopt" id="paOptTarget" hidden><label>Luas target (m²)<input id="paTarget" inputmode="decimal" placeholder="mis. 2000"></label><label>Cara menyesuaikan<select id="paTgtMethod"><option value="geser">Geser garis sejajar</option><option value="putar">Putar pada titik awal</option></select></label><button type="button" id="paTgtSwap" title="Luas target dihitung untuk bagian di sisi lain garis">Tukar sisi</button></div>'+
            '<div class="pa-cutopt" id="paOptStrip" hidden><label>Jenis<select id="paStripType"><option value="jalan">Jalan</option><option value="sungai">Sungai</option></select></label><label>Lebar (m)<input id="paStripW" value="6" inputmode="decimal"></label></div>'+
            '<span id="paCutMsg">Ketuk peta untuk membuat garis potong yang melintasi bidang.</span>'+
            '<div class="pa-cutbtns"><button type="button" id="paCutUndoPt">Hapus titik</button><button type="button" class="primary" id="paCutDo"><i class="fas fa-cut" aria-hidden="true"></i> <span id="paCutDoTxt">Potong</span></button><button type="button" id="paCutUndo">Urungkan potongan</button></div>'+
          '</div>'+
          '<div class="pt-legend pa-legend" id="paLegend"></div>'+
          '<p class="pt-hint" id="paHint">Garis merah: kavling (tersedia). Arsir biru: bagian kavling yang tidak tersedia.</p>'+
        '</div>'+
        '<div class="pt-form">'+
          '<div id="paLuasAcuan"></div>'+
          '<div id="paBm" hidden style="margin:0 0 10px;padding:8px 10px;border-left:5px solid #d0021b;border-radius:8px;background:#fff1f2;color:#7a0c18;font-size:12px;line-height:1.45"></div>'+
          '<section class="pt-sec"><h3><i class="fas fa-th-large" aria-hidden="true"></i>Pecah bidang</h3>'+
            '<div class="pa-step pa-cut-only"><i class="fas fa-cut" aria-hidden="true"></i><div><b>Langkah 1: potong bidang menjadi kavling.</b> Ketuk titik-titik di pratinjau untuk menggambar garis potong, lalu tekan <b>Potong</b>. Dengan <b>Luas target</b>, gambar garis kira-kira sesuai sketsa dan isi luas yang diinginkan: sistem menggeser (atau memutar) garis sampai luasnya pas. Dengan <b>Jalan di area Kavling</b>, gambar as jalan atau sungai yang memotong bidang dan isi lebarnya. Jalan/sungai di luar bidang digambar dengan tombol pensil di bawah +/− pada pratinjau. Tekan <b>Selesai</b> untuk lanjut ke analisis dan cetak.</div></div>'+
            '<div class="pt-seg" role="tablist"><button type="button" class="on" data-pa-src="sel">Bidang terpilih</button><button type="button" data-pa-src="file">Unggah rencana kavling</button></div>'+
            '<div id="paSrcNib" hidden><label>Ganti bidang dari poligon sedesa (NIB)<input id="paNibPick" list="paNibList" autocomplete="off" placeholder="Ketik atau pilih NIB…"></label><datalist id="paNibList"></datalist></div>'+
            '<div id="paSrcFile" hidden><div class="pt-actions"><button type="button" class="pt-mini primary" id="paFilePick"><i class="fas fa-upload" aria-hidden="true"></i>Unggah SHP (.zip) / KML / GeoJSON</button></div><p class="pt-note" style="margin:0 0 6px">Satu poligon untuk satu kavling. Bila berkas hanya berisi satu bidang, gunakan "Bagi otomatis" di bawah.</p></div>'+
            '<div id="paKavBox"></div>'+
            '<div class="pa-split pa-cut-only"><label>Jumlah<input id="paSplitN" type="number" min="2" max="60" value="2" inputmode="numeric"></label><label>Arah garis bagi<select id="paSplitDir"><option value="tegak">Tegak lurus sisi terpanjang</option><option value="sejajar">Sejajar sisi terpanjang</option></select></label><button type="button" class="pt-mini primary" id="paSplit" style="height:32px"><i class="fas fa-cut" aria-hidden="true"></i>Bagi otomatis</button></div>'+
            '<div class="pt-actions pa-cut-only"><button type="button" class="pt-mini" id="paUnsplit"><i class="fas fa-undo" aria-hidden="true"></i>Kembalikan bidang asal</button></div>'+
            '<p class="pt-note pa-cut-only" id="paSplitNote" style="margin:0">Bagi otomatis membagi bidang menjadi kavling dengan luas sama besar. Ubah jenis menjadi "Jalan" untuk bagian yang menjadi fasilitas umum.</p>'+
            '<button type="button" class="pt-btn primary pa-next pa-cut-only" id="paCutDone"><i class="fas fa-check" aria-hidden="true"></i>Selesai, lanjut ke analisis</button>'+
            '<button type="button" class="pt-mini pa-next pa-done-only" id="paCutAgain"><i class="fas fa-cut" aria-hidden="true"></i>Ubah pecahan bidang</button>'+
          '</section>'+
          '<section class="pt-sec"><h3><i class="fas fa-road" aria-hidden="true"></i>Garis jalan dan sungai</h3>'+
            '<label class="pt-check"><input type="checkbox" id="paShpJalan" checked>Tampilkan jalan dari SHP jaringan jalan KSB</label>'+
            '<label class="pt-check"><input type="checkbox" id="paOsm" checked>Lengkapi jalan dan sungai dari OpenStreetMap (bila tersambung internet)</label>'+
            '<div class="pt-actions"><button type="button" class="pt-mini" id="paAutoEdit"><i class="fas fa-project-diagram" aria-hidden="true"></i>Perbaiki titik garis otomatis</button></div>'+
            '<p class="pt-note" style="margin:0 0 6px">Bila garis jalan tidak sesuai citra: hilangkan centang untuk menyembunyikannya lalu gambar sendiri dengan tombol pensil, atau tekan <b>Perbaiki titik garis otomatis</b> agar titiknya bisa digeser, ditambah, atau dihapus.</p>'+
            '<div id="paUlList"></div><p class="pt-note" style="margin:4px 0 0">Garis gambar sendiri dan garis yang diperbaiki ikut tercetak dan tidak memotong bidang.</p></section>'+
          '<section class="pt-sec pa-later"><h3><i class="fas fa-heading" aria-hidden="true"></i>Judul peta</h3>'+
            '<label>Nama pemohon<input id="paPemohon" placeholder="mis. SHERLY KIROYAN"></label>'+
            '<label>Tema<input id="paTema" list="paTemaList"></label><datalist id="paTemaList">'+TEMA.map(function(t){return '<option value="'+esc(t)+'">';}).join('')+'</datalist>'+
            '<div class="pt-row3"><label>Wilayah<select id="paDesaWord"><option>Desa/Kel</option><option>Desa</option><option>Kelurahan</option></select></label><label>Nama desa/kelurahan<input id="paDesa"></label></div>'+
            '<div class="pt-row"><label>Kecamatan<input id="paKec"></label><label>Tahun<input id="paTahun" inputmode="numeric"></label></div>'+
            '<div class="pt-row"><label>Nomor<input id="paNomor" placeholder="(boleh dikosongkan)"></label><label>Tanggal<input id="paTanggalJudul" placeholder="(boleh dikosongkan)" title="Otomatis tanggal peta dibuat; boleh diubah"></label></div></section>'+
          '<section class="pt-sec pa-later"><h3><i class="fas fa-list" aria-hidden="true"></i>Isian keterangan bidang</h3>'+
            '<label>SHM/Nibel Nomor<input id="paHak"></label>'+
            '<label>Penggunaan<input id="paGuna" list="paGunaList"></label><datalist id="paGunaList">'+GUNA.map(function(t){return '<option value="'+esc(t)+'">';}).join('')+'</datalist>'+
            '<label>Sumber arahan fungsi kawasan<select id="paPola">'+POLA.map(function(p){return '<option value="'+p.id+'">'+esc(p.label)+'</option>';}).join('')+'</select></label>'+
            '<label>Arahan Fungsi Kawasan RTRW/RDTR<input id="paArahan"></label>'+
            '<label style="margin-bottom:4px">Bagian kavling "Tidak Tersedia" bila beririsan dengan</label>'+
            FACTORS.map(function(f){return '<label class="pt-check"><input type="checkbox" data-pa-factor="'+f.id+'"'+(f.on?' checked':'')+'>'+esc(f.label)+'</label>';}).join('')+
            '<label>Catatan<input id="paCatatan"></label></section>'+
          '<section class="pt-sec pa-later"><h3><i class="fas fa-clipboard-check" aria-hidden="true"></i>Pertimbangan dan kesimpulan</h3>'+
            '<p class="pt-note" style="margin:0 0 7px">Disusun otomatis dari hasil analisis. Satu baris satu butir; teks di antara ** dicetak tebal.</p>'+
            '<label>Dasar validasi<textarea id="paDasar" class="pa-ta-sm" title="Bisa disunting. Nama peraturan pada baris pertama diingat untuk peta berikutnya."></textarea></label><p class="pa-note" style="margin:-2px 0 6px;font-size:11px;color:#5b6e69">Nama peraturan bisa disunting; suntingan baris pertama diingat untuk peta berikutnya.</p>'+
            '<label>Permohonan Saudara dapat disampaikan sebagai berikut<textarea id="paPert" class="pa-ta-sm"></textarea></label>'+
            '<label>Keputusan<select id="paKeputusan"><option value="auto">Otomatis dari ketersediaan kavling</option><option value="Disetujui">Disetujui</option><option value="Disetujui Sebagian">Disetujui Sebagian</option><option value="Tidak Disetujui">Tidak Disetujui</option></select></label>'+
            '<label>Kesimpulan<textarea id="paKes"></textarea></label>'+
            '<div style="display:flex;gap:8px;align-items:center"><button type="button" class="pt-mini" id="paRegen"><i class="fas fa-sync-alt" aria-hidden="true"></i> Susun ulang otomatis</button><span class="pt-note" id="paTextNote"></span></div></section>'+
          '<section class="pt-sec pa-later"><h3><i class="fas fa-map" aria-hidden="true"></i>Tata letak</h3>'+
            '<div class="pt-row"><label>Ukuran kertas<select id="paPaper">'+Object.keys(PAPERS).map(function(k){return '<option value="'+k+'">'+esc(PAPERS[k].label)+'</option>';}).join('')+'</select></label><label>Skala<select id="paScale"></select></label></div>'+
            '<label>Tata letak peta<select id="paLayoutMode"><option value="flex">Fleksibel: peta diperbesar bila ada ruang kosong</option><option value="fixed">Tetap: ukuran peta tetap</option></select></label>'+
            '<label>Peta dasar<select id="paBase">'+BASES.map(function(b,i){return '<option value="'+i+'">'+esc(b.name)+'</option>';}).join('')+'</select></label></section>'+
          '<section class="pt-sec pa-later"><h3><i class="fas fa-user-check" aria-hidden="true"></i>Analis dan pengesahan</h3>'+
            '<label>Tanggal<input id="paTgl"></label>'+
            '<div class="pt-row"><label>Dianalisis oleh<input id="paAnalis"></label><label>Diperiksa oleh<input id="paPemeriksa"></label></div>'+
            '<label>Atas nama<input id="paAn"></label><label>Jabatan<input id="paJabatan"></label><label>Kantor<input id="paKantor"></label>'+
            '<div class="pt-row"><label>Nama pejabat<input id="paPejabat"></label><label>NIP<input id="paNip" inputmode="numeric"></label></div>'+
            '<p class="pt-note">Nama analis, pemeriksa, pejabat, kantor, tema, dan ukuran kertas diingat di perangkat ini.</p></section>'+
        '</div>'+
      '</div>'+
      '<footer class="pt-foot"><span id="paStatus"></span><button class="pt-btn" type="button" data-pa-close>Batal</button><button class="pt-btn primary" id="paPrint" type="button"><i class="fas fa-file-pdf" aria-hidden="true"></i>Cetak Peta Analisis</button></footer>'+
    '</section>';
  document.body.appendChild(shell);
  $('paScale').innerHTML='<option value="auto">Otomatis</option>'+SCALES.map(function(s){return '<option value="'+s+'">1 : '+s.toLocaleString('id-ID')+'</option>';}).join('');
  var fileInput=document.createElement('input');fileInput.type='file';fileInput.accept='.zip,.kml,.geojson,.json';fileInput.hidden=true;document.body.appendChild(fileInput);

  var st={open:false,ulines:[],drawing:null,step:'cut',hist:[],cutPts:[],cutMode:'free',tgtSide:1,tgt:null,src:'sel',origin:null,kav:[],model:null,villages:null,map:null,base:null,groups:null,center:null,edited:{},token:0,nib:'',osm:null,osmKey:'',luas:null,acuan:'peta',scale:1};

  /* ---------- Sumber bidang ---------- */
  function polysOf(gj){
    var out=[];if(!gj)return out;
    (gj.type==='FeatureCollection'?gj.features:[gj]).forEach(function(f){
      if(!f||!f.geometry)return;
      try{turf.flatten(f).features.forEach(function(p){if(p.geometry&&p.geometry.type==='Polygon'&&areaOf(p)>=1)out.push({type:'Feature',properties:Object.assign({},f.properties||{}),geometry:p.geometry});});}catch(_e){}
    });
    return out;
  }
  function explorer(){return window.sobatExplorer||null;}
  function exFeatures(){var e=explorer();return e?e.features():[];}
  function exValue(f,name){var e=explorer();var v=e?e.value(f,name):'';return String(v==null?'':v).trim();}
  // Bidang aktif di peta: hasil digitasi, koordinat manual, KKPR, atau berkas unggah kecil (bukan SHP persil besar).
  function mapPolys(){
    var dg=polysOf(window.sobatDigitizedGeojson);if(dg.length)return dg;
    var up=polysOf(window.lastUploadedFeature);
    return up.length&&up.length<=200?up:[];
  }
  function kavFrom(list){
    return list.map(function(f,i){var p=f.properties||{},jt=String(p.JENIS||p.Jenis||p.jenis||p.KETERANGAN||p.Keterangan||p.Nama||p.NAMA||''),j=/sungai|saluran/i.test(jt)?'sungai':/jalan|fasum|fasilitas/i.test(jt)?'jalan':'kavling';return {f:{type:'Feature',properties:{},geometry:f.geometry},no:i+1,jenis:j,status:'auto',hit:null,hitArea:0,factors:[]};});
  }
  function luasTool(){return window.sobatLuas||null;}
  function renderAcuan(){
    var box=$('paLuasAcuan'),L2=luasTool();if(!box)return;
    box.innerHTML=st.luas&&L2?L2.choiceHtml('paAcuan',st.luas.info,st.luas.geom,st.acuan):'';
  }
  function setAcuan(v){
    var L2=luasTool();st.acuan=v==='tertulis'?'tertulis':'peta';
    st.scale=L2&&st.luas?L2.factor(st.luas.info,st.luas.geom,st.acuan):1;
    renderAcuan();
  }
  // Tanda bidang bermasalah (js/bidang-bermasalah.js): hanya terisi untuk pegawai yang sudah masuk.
  function bm(){var B=window.sobatBermasalah;return B&&B.aktif()?B:null;}
  function bmCek(){
    var B=bm(),out={diri:null,lain:[]};if(!B||!st.origin)return out;
    out.diri=st.bmF?B.info(st.bmF):null;
    var nib=out.diri?out.diri.nib:'';
    out.lain=B.hits({type:'FeatureCollection',features:st.origin.list}).filter(function(x){return x.nib!==nib;});
    return out;
  }
  function bmLines(){
    var c=bmCek(),out=[];
    if(c.diri)out.push('Bidang tanah dimohon (NIB '+c.diri.nib+') tercatat dalam register bidang bermasalah Kantor Pertanahan dengan status '+c.diri.status+(c.diri.ket?' ('+c.diri.ket+')':''));
    if(c.lain.length)out.push('Bidang tanah dimohon bertampalan dengan '+c.lain.length+' bidang yang tercatat bermasalah: '+c.lain.slice(0,6).map(function(x){return 'NIB '+x.nib+' ('+x.status+', ± '+num(x.area)+' m2)';}).join(', ')+(c.lain.length>6?' dan '+(c.lain.length-6)+' bidang lain':''));
    return out;
  }
  function bmBanner(){
    var box=$('paBm');if(!box)return;
    var c=bmCek();
    if(!c.diri&&!c.lain.length){box.hidden=true;box.innerHTML='';return;}
    box.hidden=false;
    box.innerHTML='<b style="color:#b00020"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> '+(c.diri?'Bidang tercatat bermasalah: '+esc(c.diri.status)+'</b>'+(c.diri.ket?'<br>'+esc(c.diri.ket):''):'Bertampalan dengan '+c.lain.length+' bidang bermasalah</b>')+
      (c.lain.length?'<br>'+esc(c.lain.slice(0,4).map(function(x){return 'NIB '+x.nib+' ('+x.status+')';}).join(', '))+(c.lain.length>4?' …':''):'')+
      '<br><span style="font-size:11px;color:#7a4a50">Sumber: register bidang bermasalah Kantah (internal). Butir ini juga ditambahkan ke pertimbangan dan bisa disunting.</span>';
  }
  function setOrigin(list,label,nib){
    var L2=luasTool();
    st.luas=L2?{info:L2.attr(list),geom:list.reduce(function(sum,f){return sum+rawArea(f);},0)}:null;
    st.acuan='peta';st.scale=1;renderAcuan();
    st.origin={list:list.map(function(f){return {type:'Feature',properties:{},geometry:f.geometry};}),label:label};
    st.nib=nib||'';
    st.kav=kavFrom(list);st.center=null;st.hist=[];st.cutPts=[];if(st.step!=='cut'&&st.open){st.step='cut';shell.classList.add('pa-cutting');$('paPrint').disabled=true;}
    if(nib)$('paHak').value=nib;
    if(!nib)st.bmF=null;
    bmBanner();
    analyse();
  }
  function clearOrigin(msg){st.bmF=null;var bb=$('paBm');if(bb){bb.hidden=true;bb.innerHTML='';}st.luas=null;st.acuan='peta';st.scale=1;renderAcuan();st.origin=null;st.kav=[];st.model=null;st.token++;renderKav();regenAll(true);renderPreview();$('paStatus').textContent=msg||'';}
  // Bidang yang sedang dianalisis di panel: poligon terpilih dari SHP sedesa, atau bidang digitasi/unggah.
  function selectedSource(){
    var g=st.selGeo,e=explorer(),list=exFeatures();
    var feats=g?(g.type==='FeatureCollection'?g.features:[g]):[];
    var ex=feats.filter(function(f){return list.indexOf(f)>=0||(f.properties&&f.properties.__SOBAT_EXPLORER_SELECTED===true&&e&&list[e.selectedIndex()]===f);})[0];
    if(ex)return {nib:ex};
    var polys=polysOf(g);if(polys.length)return {polys:polys};
    var f=e&&list[e.selectedIndex()];if(f)return {nib:f};
    polys=mapPolys();return polys.length?{polys:polys}:null;
  }
  function useSource(src,silent){
    st.src=src;
    shell.querySelectorAll('[data-pa-src]').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-pa-src')===src);});
    $('paSrcNib').hidden=!(src==='sel'&&exFeatures().length);$('paSrcFile').hidden=src!=='file';
    if(silent)return;
    if(src==='sel'){
      var s0=selectedSource();
      if(s0&&s0.nib)useNib(s0.nib);
      else if(s0)setOrigin(s0.polys,s0.polys.length>1?s0.polys.length+' poligon':'Bidang terpilih','');
      else clearOrigin(exFeatures().length?'Pilih bidang pada poligon sedesa.':'Unggah SHP poligon sedesa lalu pilih satu bidang.');
    }
    else{clearOrigin('Unggah berkas rencana kavling.');}
  }
  function useNib(f){
    var nib=exValue(f,'nib');$('paNibPick').value=nib;
    var desa=exValue(f,'village'),kec=exValue(f,'district').replace(/^Kec(amatan)?\.?\s*/i,'');
    if(desa)$('paDesa').value=titleCase(desa);if(kec)$('paKec').value=titleCase(kec);
    st.bmF=f;setOrigin(polysOf(f),'NIB '+(nib||'—'),nib);
  }
  function readUpload(file){
    var name=file.name.toLowerCase();
    if(/\.zip$/.test(name))return file.arrayBuffer().then(function(b){if(typeof window.shp!=='function')throw new Error('Pembaca SHP tidak tersedia.');return window.shp(b);});
    if(/\.kml$/.test(name))return file.text().then(function(t){var tl=window.sobatTools;if(!tl||!tl.parseKml)throw new Error('Pembaca KML tidak tersedia.');return tl.parseKml(t);});
    return file.text().then(function(t){return JSON.parse(t);});
  }
  function handleFile(file){
    $('paStatus').textContent='Membaca '+file.name+'…';
    readUpload(file).then(function(data){
      var list=[];(Array.isArray(data)?data:[data]).forEach(function(d){list=list.concat(polysOf(d));});
      if(!list.length)throw new Error('Berkas tidak berisi poligon.');
      if(list.length>200)throw new Error('Berkas berisi '+list.length+' poligon. Untuk SHP persil besar gunakan pilihan "NIB dari SHP".');
      setOrigin(list,file.name,'');toast(file.name+': '+list.length+' kavling dimuat.',3500);
    }).catch(function(err){$('paStatus').textContent=(err&&err.message)||'Berkas tidak dapat dibaca.';});
  }

  /* ---------- Bagi otomatis menjadi N kavling sama luas ---------- */
  function splitFeature(f,n,dir){
    var c=turf.centroid(f).geometry.coordinates,kx=111320*Math.cos(c[1]*Math.PI/180),ky=110574;
    function xy(p){return [(p[0]-c[0])*kx,(p[1]-c[1])*ky];}
    function ll(p){return [p[0]/kx+c[0],p[1]/ky+c[1]];}
    var hull=null;try{hull=turf.convex(f);}catch(_e){}
    var ring=(hull||f).geometry.coordinates[0],best=0,ang=0;
    for(var i=0;i<ring.length-1;i++){var a=xy(ring[i]),b=xy(ring[i+1]),d=Math.hypot(b[0]-a[0],b[1]-a[1]);if(d>best){best=d;ang=Math.atan2(b[1]-a[1],b[0]-a[0]);}}
    if(dir==='sejajar')ang+=Math.PI/2;
    var ux0=Math.cos(ang),uy0=Math.sin(ang),tmin=Infinity,tmax=-Infinity,smin=Infinity,smax=-Infinity;
    f.geometry.coordinates[0].forEach(function(p){var q=xy(p),t=q[0]*ux0+q[1]*uy0,s=-q[0]*uy0+q[1]*ux0;tmin=Math.min(tmin,t);tmax=Math.max(tmax,t);smin=Math.min(smin,s);smax=Math.max(smax,s);});
    smin-=5;smax+=5;
    function rect(t0,t1){var pts=[[t0,smin],[t1,smin],[t1,smax],[t0,smax],[t0,smin]].map(function(p){return ll([p[0]*ux0-p[1]*uy0,p[0]*uy0+p[1]*ux0]);});return turf.polygon([pts]);}
    function clipArea(t0,t1){try{var x=turf.intersect(f,rect(t0,t1));return x?areaOf(x):0;}catch(_e){return 0;}}
    var total=areaOf(f),cuts=[tmin-5];
    for(var k=1;k<n;k++){
      var target=total*k/n,lo=cuts[cuts.length-1],hi=tmax;
      for(var it=0;it<36;it++){var mid=(lo+hi)/2;if(clipArea(tmin-5,mid)<target)lo=mid;else hi=mid;}
      cuts.push((lo+hi)/2);
    }
    cuts.push(tmax+5);
    var out=[];
    for(var j=0;j<n;j++){try{var piece=turf.intersect(f,rect(cuts[j],cuts[j+1]));if(piece&&areaOf(piece)>=1)out.push({type:'Feature',properties:{},geometry:piece.geometry});}catch(_e2){}}
    return out;
  }
  function doSplit(){
    if(!st.origin){toast('Pilih bidang terlebih dahulu.',3000);return;}
    var n=Math.max(2,Math.min(60,Math.round(Number($('paSplitN').value)||2))),dir=$('paSplitDir').value;
    var base=st.origin.list;
    if(base.length!==1){
      // Lebih dari satu poligon: satukan dulu bila bisa.
      try{var acc=base[0];for(var i=1;i<base.length;i++)acc=turf.union(acc,base[i]);var fl=polysOf(acc);if(fl.length!==1)throw new Error('multi');base=fl;}catch(_e){toast('Bidang terdiri dari beberapa poligon terpisah; bagi otomatis hanya untuk satu bidang.',4500);return;}
    }
    var pieces=splitFeature(base[0],n,dir);
    if(pieces.length<2){toast('Bidang tidak dapat dibagi.',3500);return;}
    pushHist();st.kav=kavFrom(pieces);st.edited={};analyse();
    toast('Bidang dibagi menjadi '+pieces.length+' kavling (± '+num(areaOf(base[0])/pieces.length)+' m² per kavling).',4000);
  }
  function unsplit(){if(!st.origin)return;pushHist();st.kav=kavFrom(st.origin.list);st.edited={};analyse();}

  /* ---------- Potong manual (pecah bidang) ---------- */
  function pushHist(){st.hist.push(st.kav.map(function(k){return {f:k.f,jenis:k.jenis,status:k.status,target:k.target};}));if(st.hist.length>40)st.hist.shift();}
  function undoCut(){var h=st.hist.pop();if(!h)return;st.kav=h.map(function(x){var k=kavFrom([x.f])[0];k.jenis=x.jenis;k.status=x.status;k.target=x.target;return k;});st.cutPts=[];analyse();}
  function frameAt(lat){return {kx:111320*Math.cos(lat*Math.PI/180),ky:110574};}
  function numIn(id){var v=String($(id).value||'').replace(/\s/g,'');if(/,/.test(v))v=v.replace(/\./g,'').replace(',','.');else if(/^\d{1,3}(\.\d{3})+$/.test(v))v=v.replace(/\./g,'');return Number(v);}
  // Garis yang diketuk dengan ujung diperpanjang, agar titik yang sedikit di dalam batas tetap memotong habis.
  function cutCoords(extra){
    var f=frameAt(st.cutPts[0].lat),co=st.cutPts.map(function(p){return [p.lng,p.lat];});
    function ext(a,b){var dx=(a[0]-b[0])*f.kx,dy=(a[1]-b[1])*f.ky,d=Math.hypot(dx,dy)||1;return [a[0]+dx/d*extra/f.kx,a[1]+dy/d*extra/f.ky];}
    co[0]=ext(co[0],co[1]);co[co.length-1]=ext(co[co.length-1],co[co.length-2]);
    return co;
  }
  function stripGeom(){
    var w=numIn('paStripW');if(!(w>0&&w<200))return null;
    try{return turf.buffer(turf.lineString(cutCoords(w+3)),w/2,{units:'meters'});}catch(_e){return null;}
  }
  /* Potong berdasarkan luas target: garis sketsa digeser sejajar (atau diputar pada titik awal) dengan
     pencarian biner sampai bagian di satu sisi garis seluas target. Sisa bidang menjadi bagian lain. */
  function solveTarget(){
    var T=numIn('paTarget');if(!(T>0))return {err:'Isi luas target (m²).'};
    var co=st.cutPts.map(function(p){return [p.lng,p.lat];}),line=turf.lineString(co),k=null;
    var mid=turf.midpoint(turf.point(co[0]),turf.point(co[co.length-1]));
    st.kav.some(function(x){try{if(turf.booleanPointInPolygon(mid,x.f)){k=x;return true;}}catch(_e){}return false;});
    if(!k)st.kav.some(function(x){try{if(turf.booleanIntersects(x.f,line)){k=x;return true;}}catch(_e){}return false;});
    if(!k)return {err:'Gambar garis di atas bagian yang akan dipotong.'};
    if(T>=k.area-0.5)return {err:'Luas target harus lebih kecil dari luas bagian ini ('+num(k.area)+' m²).'};
    var o=co[0],f=frameAt(o[1]),putar=$('paTgtMethod').value==='putar';
    function xy(p){return [(p[0]-o[0])*f.kx,(p[1]-o[1])*f.ky];}
    function ll(p){return [p[0]/f.kx+o[0],p[1]/f.ky+o[1]];}
    var P=co.map(xy),bb=turf.bbox(k.f),D=Math.hypot((bb[2]-bb[0])*f.kx,(bb[3]-bb[1])*f.ky)*2+50;
    var z0=P[P.length-1],l0=Math.hypot(z0[0],z0[1])||1,n0=[-z0[1]/l0*st.tgtSide,z0[0]/l0*st.tgtSide];
    // Setengah bidang di satu sisi garis (garis diperpanjang D di kedua ujung).
    function half(Q){
      var a=Q[0],z=Q[Q.length-1],qu=[z[0]-a[0],z[1]-a[1]],ql=Math.hypot(qu[0],qu[1])||1;qu=[qu[0]/ql,qu[1]/ql];
      var qn=[-qu[1]*st.tgtSide,qu[0]*st.tgtSide],s0=[a[0]-qu[0]*D,a[1]-qu[1]*D],e=[z[0]+qu[0]*D,z[1]+qu[1]*D];
      var ring=[s0].concat(Q).concat([e,[e[0]+qn[0]*D*2,e[1]+qn[1]*D*2],[s0[0]+qn[0]*D*2,s0[1]+qn[1]*D*2],s0]);
      return turf.polygon([ring.map(ll)]);
    }
    function shape(t){
      if(putar){var c=Math.cos(t),sn=Math.sin(t);return P.map(function(p){return [p[0]*c-p[1]*sn,p[0]*sn+p[1]*c];});}
      return P.map(function(p){return [p[0]+n0[0]*t,p[1]+n0[1]*t];});
    }
    function area(t){try{var x=turf.intersect(k.f,half(shape(t)));return x?areaOf(x):0;}catch(_e){return NaN;}}
    var lo=putar?-Math.PI/2+0.02:-D,hi=putar?Math.PI/2-0.02:D,alo=area(lo),ahi=area(hi);
    if(!isFinite(alo)||!isFinite(ahi)||(T-alo)*(T-ahi)>0)return {err:'Luas target tidak tercapai dengan '+(putar?'memutar garis pada titik awal. Pindahkan titik awal atau pakai Geser garis sejajar.':'menggeser garis.')};
    var dec=alo>ahi;
    for(var i=0;i<60;i++){var m=(lo+hi)/2,am=area(m);if(!isFinite(am))break;if((am>T)===dec)lo=m;else hi=m;if(Math.abs(am-T)<0.02)break;}
    var t=(lo+hi)/2,hp=half(shape(t)),piece=null,rest=null;
    try{piece=turf.intersect(k.f,hp);rest=turf.difference(k.f,hp);}catch(_e){}
    if(!piece||!rest)return {err:'Bidang tidak dapat dipotong pada posisi ini.'};
    return {k:k,piece:piece,rest:rest,area:areaOf(piece),target:T,line:shape(t).map(ll)};
  }
  var tgtTimer=null;
  function drawCut(){
    if(!st.map)return;if(!st.cutLayer)st.cutLayer=L.layerGroup().addTo(st.map);
    st.cutLayer.clearLayers();clearTimeout(tgtTimer);
    var pts=st.cutPts,mode=st.cutMode,msg=$('paCutMsg'),sungai=$('paStripType').value==='sungai';msg.className='';
    if(mode==='strip'&&pts.length>1){var sg=stripGeom();if(sg)L.geoJSON(sg,{interactive:false,style:{color:sungai?'#0aa7b5':'#b42318',weight:1.5,fillColor:sungai?'#18d6e0':'#ff8a80',fillOpacity:.45}}).addTo(st.cutLayer);}
    if(pts.length>1)L.polyline(pts,{color:'#ffffff',weight:5,opacity:.9,interactive:false}).addTo(st.cutLayer);
    if(pts.length>1)L.polyline(pts,{color:'#b42318',weight:2.5,dashArray:'6 4',interactive:false}).addTo(st.cutLayer);
    pts.forEach(function(p){L.circleMarker(p,{radius:4,color:'#fff',weight:1.5,fillColor:'#b42318',fillOpacity:1,interactive:false}).addTo(st.cutLayer);});
    var b=function(id,on){var e=$(id);if(e)e.disabled=!on;};
    b('paCutUndoPt',pts.length>0);b('paCutDo',pts.length>1);b('paCutUndo',st.hist.length>0);
    $('paCutDoTxt').textContent=mode==='strip'?'Terapkan':'Potong';
    st.tgt=null;
    if(pts.length<2){msg.textContent=mode==='strip'?'Ketuk titik-titik di sepanjang as jalan/sungai.':mode==='target'?'Gambar garis potong kira-kira sesuai sketsa, lalu isi luas target.':'Ketuk peta untuk membuat garis potong yang melintasi bidang.';return;}
    if(mode==='free'){msg.textContent='Tambah titik bila garis perlu berbelok, lalu tekan Potong.';return;}
    if(mode==='strip'){var okw=!!stripGeom();msg.textContent=okw?'Pratinjau '+(sungai?'sungai':'jalan')+' selebar '+numIn('paStripW')+' m. Tekan Terapkan.':'Isi lebar (m).';b('paCutDo',okw);return;}
    b('paCutDo',false);msg.textContent='Menghitung posisi garis…';
    tgtTimer=setTimeout(function(){
      var r=solveTarget();st.tgt=r.err?null:r;
      if(r.err){msg.textContent=r.err;msg.className='err';return;}
      L.geoJSON(r.piece,{interactive:false,style:{color:'#11683f',weight:2,fillColor:'#2ecc71',fillOpacity:.45}}).addTo(st.cutLayer);
      L.polyline(r.line.map(function(p){return [p[1],p[0]];}),{color:'#11683f',weight:3,interactive:false}).addTo(st.cutLayer);
      msg.textContent='Bagian hijau: '+num(r.area)+' m² (target '+num(r.target)+' m²). Tekan Potong, atau Tukar sisi.';msg.className='ok';b('paCutDo',true);
    },120);
  }
  function performCut(){
    if(st.cutPts.length<2)return;
    if(st.cutMode==='target')return commitTarget();
    if(st.cutMode==='strip')return commitStrip();
    var line=turf.lineString(cutCoords(3)),blade;
    try{blade=turf.buffer(line,0.01,{units:'meters'});}catch(_e){toast('Garis potong tidak valid.',3000);return;}
    var out=[],changed=0;
    st.kav.forEach(function(k){
      var hit=false;try{hit=turf.booleanIntersects(k.f,line);}catch(_e){}
      if(!hit){out.push(k);return;}
      var pieces=[];try{pieces=polysOf(turf.difference(k.f,blade)).filter(function(p){return areaOf(p)>=0.5;});}catch(_e2){}
      if(pieces.length<2){out.push(k);return;}
      changed++;
      pieces.forEach(function(pc){var n=kavFrom([pc])[0];n.jenis=k.jenis;out.push(n);});
    });
    if(!changed){toast('Garis potong harus melintasi bidang dari sisi ke sisi.',3500);return;}
    pushHist();st.kav=out;st.cutPts=[];st.edited={};analyse();
    toast('Bidang dipotong. Sekarang ada '+st.kav.length+' bagian.',2500);
  }
  function commitTarget(){
    var r=st.tgt||solveTarget();if(r.err||!r.k){toast(r.err||'Luas target belum dihitung.',3500);return;}
    var out=[];
    st.kav.forEach(function(k){
      if(k!==r.k){out.push(k);return;}
      var p=kavFrom([{type:'Feature',properties:{},geometry:r.piece.geometry}])[0];p.jenis=k.jenis;p.target=r.target;out.push(p);
      polysOf(r.rest).filter(function(x){return areaOf(x)>=0.5;}).forEach(function(x){var n=kavFrom([x])[0];n.jenis=k.jenis;out.push(n);});
    });
    pushHist();st.kav=out;st.cutPts=[];st.tgt=null;st.edited={};$('paTarget').value='';analyse();
    toast('Bagian seluas '+num(r.area)+' m² dipotong (target '+num(r.target)+' m²).',3500);
  }
  function commitStrip(){
    var sg=stripGeom();if(!sg){toast('Isi lebar jalan/sungai (m).',3000);return;}
    var type=$('paStripType').value,out=[],parts=[];
    st.kav.forEach(function(k){
      var hit=false;try{hit=turf.booleanIntersects(k.f,sg);}catch(_e){}
      if(!hit){out.push(k);return;}
      var inter=null,rest=null;try{inter=turf.intersect(k.f,sg);rest=turf.difference(k.f,sg);}catch(_e2){}
      if(!inter||areaOf(inter)<0.5){out.push(k);return;}
      parts.push(inter);
      polysOf(rest).filter(function(x){return areaOf(x)>=0.5;}).forEach(function(x){var n=kavFrom([x])[0];n.jenis=k.jenis;out.push(n);});
    });
    if(!parts.length){toast('Jalan/sungai harus melintasi bidang.',3500);return;}
    var acc=parts[0];for(var i=1;i<parts.length;i++){try{var u=turf.union(acc,parts[i]);if(u)acc=u;}catch(_e3){}}
    var strip=kavFrom([{type:'Feature',properties:{},geometry:acc.geometry}])[0];strip.jenis=type;out.push(strip);
    pushHist();st.kav=out;st.cutPts=[];st.edited={};analyse();
    toast((type==='sungai'?'Sungai':'Jalan')+' selebar '+numIn('paStripW')+' m ditambahkan (± '+num(areaOf(acc))+' m²).',3500);
  }
  function setCutMode(m){
    st.cutMode=m;
    shell.querySelectorAll('[data-pa-cutmode]').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-pa-cutmode')===m);});
    $('paOptTarget').hidden=m!=='target';$('paOptStrip').hidden=m!=='strip';
    drawCut();
  }
  function setStep(step){
    st.step=step;st.cutPts=[];
    shell.classList.toggle('pa-cutting',step==='cut');
    $('paPrint').disabled=step==='cut';
    $('paPrint').title=step==='cut'?'Tekan Selesai pada langkah pecah bidang terlebih dahulu':'';
    st.center=null;
    if(st.cutLayer)st.cutLayer.clearLayers();
    analyse();
  }
  function finishCut(){
    if(!st.kav.length){toast('Belum ada bidang.',3000);return;}
    // Garis yang sudah digambar tetapi belum diterapkan dipakai dulu (Potong/Terapkan), baru lanjut.
    if(st.cutPts.length>1){var before=st.kav;performCut();if(st.kav===before)return;}
    setStep('done');
    toast(kavlings().length+' kavling. Analisis dijalankan; periksa isian lalu cetak.',3500);
  }

  /* ---------- Analisis: mesin analisis SOBAT TARU + irisan faktor pembatas per kavling ---------- */
  function factorOn(id){var c=shell.querySelector('[data-pa-factor="'+id+'"]');return !!(c&&c.checked);}
  function factorGeoms(fd,box){
    var out=[];
    if(fd.id==='sigap'){
      ((window.sigapVector&&window.sigapVector.features)||[]).forEach(function(f){if(!boxesOverlap(boxOf(f),box))return;var cat=typeof window.sigapCategoryFromFeature==='function'?window.sigapCategoryFromFeature(f):null;if(cat&&cat.key==='apl')return;out.push(f);});
      return out;
    }
    if(fd.id==='rdtr-jalan'){
      // Zona Badan Jalan pada RDTR (rencana jalan) tidak tersedia untuk tapak kavling.
      ['layer_RDTRMALUK_1','layer_RDTRTALIWANG_2'].forEach(function(n){var ly=window[n];if(!ly||!ly.eachLayer)return;
        ly.eachLayer(function(sub){var f=sub.feature;if(!f||!f.geometry)return;var q=f.properties||{};if(!/badan jalan/i.test(String(q.NAMOBJ||q.NAMZON||q.NAMSZN||'')))return;if(boxesOverlap(boxOf(f),box))out.push(f);});});
      return out;
    }
    var layer=window[fd.layer];if(!layer||!layer.eachLayer)return out;
    layer.eachLayer(function(sub){
      var f=sub.feature;if(!f||!f.geometry)return;
      var b;try{var lb=sub.getBounds();b=[lb.getWest(),lb.getSouth(),lb.getEast(),lb.getNorth()];}catch(_e){b=boxOf(f);}
      if(boxesOverlap(b,box))out.push(f);
    });
    return out;
  }
  function computeHits(){
    st.kav.forEach(function(k){
      k.area=areaOf(k.f);k.hit=null;k.hitArea=0;k.factors=[];k.fa={};
      var box=turf.bbox(k.f),parts=[],isKav=k.jenis==='kavling';
      FACTORS.forEach(function(fd){
        if(!factorOn(fd.id))return;
        factorGeoms(fd,box).forEach(function(g){
          try{if(!turf.booleanIntersects(k.f,g))return;var x=turf.intersect(k.f,g),a=x?areaOf(x):0;if(a<1)return;
            k.fa[fd.id]=(k.fa[fd.id]||0)+a;
            if(isKav){parts.push(x);if(k.factors.indexOf(fd.short)<0)k.factors.push(fd.short);}}catch(_e){}
        });
      });
      if(!parts.length)return;
      var acc=parts[0];
      for(var i=1;i<parts.length;i++){try{var u=turf.union(acc,parts[i]);if(u)acc=u;}catch(_e2){}}
      k.hit=acc.geometry;k.hitArea=Math.min(k.area,areaOf(acc));
    });
  }
  // Luas irisan per faktor dijumlahkan dari tiap bagian, agar angka total sama dengan angka per kavling.
  function factorArea(id){var has=false,sum=0;st.kav.forEach(function(k){if(k.fa){has=true;sum+=k.fa[id]||0;}});return has?sum:null;}
  function kavStatus(k){
    if(k.jenis!=='kavling')return 'na';
    if(k.status==='ok')return 'ok';if(k.status==='no')return 'no';
    if(k.hitArea<1)return 'ok';
    return k.hitArea>=k.area*0.995-1?'no':'part';
  }
  function availArea(k){var s=kavStatus(k);return s==='ok'?k.area:s==='no'?0:Math.max(0,k.area-k.hitArea);}
  function kavlings(){return st.kav.filter(function(k){return k.jenis==='kavling';});}
  function result(id){var m=st.model;if(!m)return null;return m.results.filter(function(r){return r.def.id===id;})[0]||null;}
  function analyse(){
    var token=++st.token;
    renumber();
    if(st.step==='cut'){
      // Langkah pecah bidang: cukup luas tiap kavling; analisis dijalankan setelah "Selesai".
      st.model=null;st.kav.forEach(function(k){k.area=areaOf(k.f);k.hit=null;k.hitArea=0;k.factors=[];});
      renderKav();if(st.map)applyView();renderPreview();drawCut();
      $('paStatus').textContent=st.kav.length?'Langkah 1: pecah bidang, lalu tekan Selesai.':$('paStatus').textContent;
      return;
    }
    computeHits();renderKav();
    st.model=null;
    var u=ux();
    if(!st.kav.length){regenAll(true);renderPreview();return;}
    if(st.map){applyView();}
    fetchOsm();
    renderPreview();
    $('paStatus').textContent='Menganalisis bidang…';
    setTimeout(function(){
      if(token!==st.token)return;
      if(typeof u.analysePolygon!=='function'){$('paStatus').textContent='Mesin analisis belum siap; isian perlu dilengkapi manual.';regenAll(true);return;}
      var fc={type:'FeatureCollection',features:st.kav.map(function(k){return k.f;})},model;
      try{model=u.analysePolygon(fc);}catch(_e){model=null;}
      if(!model){$('paStatus').textContent='Analisis kawasan gagal; isian perlu dilengkapi manual.';regenAll(true);return;}
      st.model=luasTool()?luasTool().scaleModel(model,st.scale):model;
      if(!st.edited.pola){$('paPola').value=defaultPola();}
      if(model.kecamatan&&!$('paKec').value)$('paKec').value=titleCase(model.kecamatan);
      regenAll(false);renderKav();
      var pend=result('sigap');
      $('paStatus').textContent=pend&&pend.pending?'Analisis selesai; data kawasan hutan masih dimuat.':'Analisis selesai.';
      if(pend&&pend.pending&&!st.retry){st.retry=true;setTimeout(function(){st.retry=false;if(token===st.token&&st.open)analyse();},4000);}
      if(typeof u.lookupVillages==='function'){
        Promise.resolve(u.lookupVillages(model)).then(function(v){
          if(token!==st.token||!v||!v.length)return;st.villages=v;
          if(!st.edited.desa)$('paDesa').value=titleCase(v[0].name||'');
          if(v[0].kecamatan&&!st.edited.kec)$('paKec').value=titleCase(v[0].kecamatan);
        }).catch(function(){});
      }
    },30);
  }
  function renumber(){var n=0;st.kav.forEach(function(k){k.no=k.jenis==='kavling'?++n:0;});}

  /* ---------- Teks otomatis ---------- */
  function polaSrc(){return POLA.filter(function(p){return p.id===$('paPola').value;})[0]||POLA[2];}
  function defaultPola(){for(var i=0;i<POLA.length;i++){var r=result(POLA[i].id);if(r&&r.inside)return POLA[i].id;}return 'rtrw';}
  function cats(r){return (r&&r.categories||[]).filter(function(c){return c.area>=0.5;}).sort(function(a,b){return b.area-a.area;});}
  function arahanText(){var r=result(polaSrc().id);if(!r||!r.inside)return '';var n=cats(r).map(function(c){return titleCase(c.name);});return n.some(function(x){return / dan /i.test(x);})?n.join('; '):joinDan(n);}
  function lsdArea(){var f=factorOn('lsd')?factorArea('lsd'):null;if(f!==null)return f;var r=result('lsd');return r&&r.inside?r.area:0;}
  function fasumArea(){return st.kav.filter(function(k){return k.jenis==='jalan';}).reduce(function(s,k){return s+k.area;},0);}
  function totalArea(){return st.kav.reduce(function(s,k){return s+k.area;},0);}
  function nos(list){return joinDan(list.map(function(k){return String(k.no);}));}
  function decision(){
    var v=$('paKeputusan').value;if(v!=='auto')return v;
    var ks=kavlings();if(!ks.length)return 'Disetujui';
    var bad=ks.filter(function(k){return kavStatus(k)!=='ok';}),none=ks.filter(function(k){return kavStatus(k)==='no';});
    if(!bad.length)return 'Disetujui';
    if(none.length===ks.length)return 'Tidak Disetujui';
    return 'Disetujui Sebagian';
  }
  function guna(){var g=$('paGuna').value.trim()||'Tanah Pertanian';return g.replace(/^tanah\s+/i,'lahan ').toLowerCase();}
  // Nama dasar hukum bisa disunting; versi suntingan pengguna diingat per sumber arahan.
  function legalOf(src){var l=(prefs().legal||{})[src.id];return l&&String(l).trim()?String(l).trim():src.legal;}
  function autoDasar(){var src=polaSrc(),out=[legalOf(src)];out.push(LSD_LEGAL);if(factorOn('sigap')&&result('sigap')&&result('sigap').forest)out.push('Data Kawasan Hutan Kementerian Kehutanan (SIGAP)');return out;}
  function autoPert(){
    var out=[],T=totalArea(),lsd=lsdArea();
    if(lsd>=1)out.push((lsd>=T*0.995-1?'Seluruh':'Sebagian')+' bidang tanah dimohon berada di dalam LSD seluas ± '+num(lsd)+' m2');
    else out.push('Lokasi bidang tanah dimohon berada di luar LSD');
    var h=result('sigap');if(h&&h.forest){var hc=cats(h).filter(function(c){return !/areal penggunaan lain|^apl$/i.test(c.name);});out.push('Lokasi bidang tanah dimohon beririsan dengan kawasan hutan'+(hc.length?' ('+joinDan(hc.map(function(c){return c.name;}))+')':'')+' seluas ± '+num(hc.reduce(function(s,c){return s+c.area;},0)||h.area)+' m2');}
    var p=result('pippib');if(p&&p.inside)out.push('Lokasi bidang tanah dimohon beririsan dengan PIPPIB 2025 seluas ± '+num(p.area)+' m2');
    ['sempadan-sungai','sempadan-pantai'].forEach(function(id){var r=result(id);if(r&&r.inside)out.push('Lokasi bidang tanah dimohon beririsan dengan '+r.def.title+' seluas ± '+num(r.area)+' m2');});
    if(factorOn('rdtr-jalan')){var rj=factorArea('rdtr-jalan')||0;if(rj>=1)out.push('Sebagian bidang tanah dimohon berada pada rencana Badan Jalan (RDTR) seluas ± '+num(rj)+' m2');}
    if(factorOn('lp2b')){var l=result('lp2b');if(l&&l.inside)out.push('Lokasi bidang tanah dimohon beririsan dengan LP2B hasil verifikasi usulan 2026 (belum penetapan) seluas ± '+num(l.area)+' m2');}
    if(factorOn('kp2b')){var kp=result('kp2b');if(kp&&kp.inside)out.push('Lokasi bidang tanah dimohon beririsan dengan KP2B RTRW Provinsi NTB'+(kp.categories&&kp.categories.length?' kategori '+kp.categories.map(function(c){return c.name;}).join(', '):'')+' seluas ± '+num(kp.area)+' m2');}
    out=out.concat(bmLines());
    out=out.concat(FIXED_PERT);
    kavlings().forEach(function(k){var s=kavStatus(k);if(s==='ok')return;out.push('Kavling nomor '+k.no+(s==='no'?' seluruhnya':' seluas ± '+num(k.hitArea)+' m2')+' beririsan dengan '+(k.factors.length?joinDan(k.factors):'faktor pembatas')+' sehingga tidak tersedia untuk tapak kavling');});
    return out;
  }
  function autoKes(){
    var d=decision(),ks=kavlings(),g=guna(),by={ok:[],part:[],no:[]};
    ks.forEach(function(k){var x=kavStatus(k);if(by[x])by[x].push(k);});
    var first='Berdasarkan Permohonan dan Keterangan tersebut diatas. Rencana Tapak Kavling **'+d+'** ';
    if(d==='Disetujui')first+='sebagai kelengkapan permohonan pemecahan bidang tanah dengan catatan bidang sebagai '+g;
    else if(d==='Disetujui Sebagian'){
      var parts=[];
      if(by.ok.length)parts.push('kavling nomor '+nos(by.ok));
      by.part.forEach(function(k){parts.push('kavling nomor '+k.no+' hanya pada bagian di luar '+(k.factors.length?joinDan(k.factors):'faktor pembatas')+' (± '+num(Math.max(0,k.area-k.hitArea))+' m2)');});
      first+='sebagai kelengkapan permohonan pemecahan bidang tanah dengan catatan bidang sebagai '+g+(parts.length?', yaitu '+(parts.length>1?parts.slice(0,-1).join(', ')+', serta '+parts[parts.length-1]:parts[0]):'')+(by.no.length?'; kavling nomor '+nos(by.no)+' tidak tersedia':'');
    }
    else first+='sebagai kelengkapan permohonan pemecahan bidang tanah karena bidang yang dimohon tidak tersedia untuk tapak kavling';
    return [first].concat(FIXED_KES);
  }
  function regenAll(force){
    var has=!!st.kav.length;
    if(force||!st.edited.arahan)$('paArahan').value=has?arahanText():'';
    if(force||!st.edited.dasar)$('paDasar').value=has?autoDasar().join('\n'):'';
    if(force||!st.edited.pert)$('paPert').value=has?autoPert().join('\n'):'';
    if(force||!st.edited.kes)$('paKes').value=has?autoKes().join('\n'):'';
    if(force){delete st.edited.arahan;delete st.edited.dasar;delete st.edited.pert;delete st.edited.kes;}
    var manual=['arahan','dasar','pert','kes'].filter(function(k){return st.edited[k];}).length;
    refreshFlex();
    $('paTextNote').textContent=!has?'':!st.model?'Menunggu hasil analisis…':manual?'Sebagian disunting manual.':'Disusun otomatis.';
  }

  /* ---------- Tabel kavling ---------- */
  var ST_LABEL={ok:'Tersedia',part:'Sebagian tidak tersedia',no:'Tidak tersedia',na:'Fasilitas umum'};
  function renderKav(){
    var box=$('paKavBox');
    if(!st.kav.length){box.innerHTML='<div class="pa-empty">'+(st.src==='file'?'Unggah berkas rencana kavling (setiap poligon = satu kavling).':'Belum ada bidang terpilih. Unggah SHP poligon sedesa, klik satu bidang, lalu tekan <b>Cetak Peta Analisis</b> di panel analisis.')+'</div>';$('paSplitNote').hidden=true;return;}
    $('paSplitNote').hidden=false;
    var T=totalArea(),cutting=st.step==='cut';
    box.innerHTML='<div class="pt-subject" style="margin-bottom:7px"><b>'+esc(st.origin?st.origin.label:'Bidang')+'</b><br>'+kavlings().length+' kavling'+(fasumArea()?' + fasum jalan':'')+(st.kav.some(function(k){return k.jenis==='sungai';})?' + sungai':'')+' • luas total '+num(T)+' m²</div>'+
      '<div class="pa-kavwrap"><table class="pa-kav"><thead><tr><th>No</th><th>Luas</th><th>Jenis</th>'+(cutting?'':'<th>Ketersediaan</th>')+'</tr></thead><tbody>'+
      st.kav.map(function(k,i){var s=kavStatus(k);return '<tr><td>'+(k.no||'–')+'</td><td class="n">'+num(k.area)+' m²'+(k.target?'<small class="'+(Math.abs(k.area-k.target)>=1?'off':'')+'">target '+num(k.target)+'</small>':'')+'</td><td><select data-pa-jenis="'+i+'"><option value="kavling"'+(k.jenis==='kavling'?' selected':'')+'>Kavling</option><option value="jalan"'+(k.jenis==='jalan'?' selected':'')+'>Jalan (fasum)</option><option value="sungai"'+(k.jenis==='sungai'?' selected':'')+'>Sungai</option></select></td>'+(cutting?'</tr>':'<td>'+
        (k.jenis==='kavling'?'<select data-pa-status="'+i+'" title="'+esc(k.factors.length?'Beririsan dengan '+joinDan(k.factors):'Tidak beririsan dengan faktor pembatas')+'"><option value="auto"'+(k.status==='auto'?' selected':'')+'>Otomatis: '+esc({ok:'tersedia',part:'sebagian',no:'tidak tersedia'}[k.hitArea<1?'ok':k.hitArea>=k.area*0.995-1?'no':'part'])+'</option><option value="ok"'+(k.status==='ok'?' selected':'')+'>Tersedia</option><option value="no"'+(k.status==='no'?' selected':'')+'>Tidak tersedia</option></select>':'<span class="pa-st '+s+'">'+(k.jenis==='sungai'?'Sungai':ST_LABEL[s])+'</span>')+'</td></tr>');}).join('')+
      '</tbody></table></div>';
  }
  shell.addEventListener('change',function(ev){
    var t=ev.target;
    if(t.matches('[data-pa-jenis]')){var k=st.kav[Number(t.getAttribute('data-pa-jenis'))];if(k){k.jenis=t.value;renumber();computeHits();renderKav();if(st.model)regenAll(false);renderPreview();}return;}
    if(t.matches('[data-pa-status]')){var k2=st.kav[Number(t.getAttribute('data-pa-status'))];if(k2){k2.status=t.value;renderKav();regenAll(false);renderPreview();}return;}
    if(t.matches('[data-pa-factor]')){computeHits();renderKav();regenAll(false);renderPreview();}
  });

  /* ---------- Jalan dan sungai ---------- */
  function localJalan(box){
    var out=[],layer=window.layer_JaringanJalanKSB;if(!layer||!layer.eachLayer)return out;
    layer.eachLayer(function(sub){var f=sub.feature;if(!f||!f.geometry)return;var b;try{var lb=sub.getBounds();b=[lb.getWest(),lb.getSouth(),lb.getEast(),lb.getNorth()];}catch(_e){b=boxOf(f);}if(boxesOverlap(b,box))out.push(f.geometry);});
    return out;
  }
  function osmBox(){if(!st.kav.length)return null;var b=turf.bbox({type:'FeatureCollection',features:st.kav.map(function(k){return k.f;})}),dx=Math.max(0.004,(b[2]-b[0])*1.5),dy=Math.max(0.004,(b[3]-b[1])*1.5);return [b[0]-dx,b[1]-dy,b[2]+dx,b[3]+dy];}
  // Jalan lingkungan dan sungai kecil umumnya belum ada di data jaringan jalan KSB; dilengkapi dari OpenStreetMap.
  function fetchOsm(){
    if(!$('paOsm').checked){st.osm=null;return Promise.resolve(null);}
    var b=osmBox();if(!b)return Promise.resolve(null);
    var key=b.map(function(v){return v.toFixed(3);}).join(',');
    if(st.osmKey===key&&st.osmPromise)return st.osmPromise;
    st.osmKey=key;st.osm=null;
    var bb=b[1]+','+b[0]+','+b[3]+','+b[2];
    var q='[out:json][timeout:20];(way["highway"]['+'"highway"!~"footway|path|steps|cycleway|bridleway|corridor|proposed|construction|elevator"]('+bb+');way["waterway"~"river|stream|canal|drain|ditch"]('+bb+'););out geom;';
    var ctl=window.AbortController?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort();},15000);
    st.osmPromise=fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:'data='+encodeURIComponent(q),headers:{'Content-Type':'application/x-www-form-urlencoded'},signal:ctl?ctl.signal:undefined})
      .then(function(r){if(!r.ok)throw new Error('osm');return r.json();})
      .then(function(j){
        clearTimeout(timer);
        var res={jalan:[],sungai:[]};
        (j.elements||[]).forEach(function(e){if(!e.geometry||e.geometry.length<2)return;var g={type:'LineString',coordinates:e.geometry.map(function(p){return [p.lon,p.lat];})};if(e.tags&&e.tags.waterway)res.sungai.push(g);else res.jalan.push(g);});
        if(st.osmKey===key){st.osm=res;renderPreview();}
        return res;
      }).catch(function(){clearTimeout(timer);return null;});
    return st.osmPromise;
  }

  /* ---------- Skala dan pratinjau ---------- */
  function baseLay(){return layoutFor($('paPaper').value);}
  /* Tata letak fleksibel: tinggi bagian keterangan/pertimbangan diukur dari isinya; ruang kosong
     dipindahkan ke peta sehingga peta lebih tinggi. Mode "Tetap" memakai ukuran baku. */
  var flexCache={key:'',l:null},INSET_MIN=28;
  function flexKey(){return [$('paPaper').value,$('paDasar').value,$('paPert').value,$('paKes').value,$('paHak').value,$('paGuna').value,$('paArahan').value,$('paCatatan').value,st.kav.length,Math.round(totalArea()),Math.round(lsdArea()),Math.round(fasumArea())].join('\u0001');}
  function lay(){
    var b=baseLay();
    if(st.measuring||!$('paLayoutMode')||$('paLayoutMode').value!=='flex'||st.step==='cut'||!st.kav.length||(window.sobatPaLayoutStyle&&window.sobatPaLayoutStyle!=='rapi'))return b;
    var key=flexKey();if(flexCache.key===key&&flexCache.l)return flexCache.l;
    var out=b;
    st.measuring=true;
    try{
      var R=collectPayload();R.style='rapi';
      var host=document.createElement('div');host.style.cssText='position:fixed;left:-20000px;top:0;width:'+b.pw+'mm;visibility:hidden;pointer-events:none';
      document.body.appendChild(host);
      var root=host.attachShadow?host.attachShadow({mode:'open'}):host;
      root.innerHTML='<style>'+sheetCss(R)+'.top{height:auto!important}.mapbox{flex:0 0 0!important;height:0!important;overflow:hidden}.mid{flex:none!important}.info{flex:none!important}.rc{overflow:visible!important}.inset{flex:0 0 '+(INSET_MIN*b.k)+'mm!important;height:'+(INSET_MIN*b.k)+'mm}</style>'+sheetHtml(R);
      var mid=root.querySelector('.mid'),lc=root.querySelector('.lc'),rc=root.querySelector('.rc');
      var sum=function(el){var t=0;if(el)Array.prototype.forEach.call(el.children,function(c){t+=c.getBoundingClientRect().height;});return t;};
      var px=Math.max(sum(lc),sum(rc));
      host.remove();
      var need=px*25.4/96+3*b.k,full=b.mid+b.gap,extra=full-need;
      if(px>0&&extra>2*b.k)out=Object.assign({},b,{mapH:b.mapH+extra,mid:b.mid-extra,flex:true});
    }catch(_e){out=b;}
    st.measuring=false;
    flexCache={key:key,l:out};
    return out;
  }
  var flexTimer=null;
  function refreshFlex(){clearTimeout(flexTimer);flexTimer=setTimeout(function(){if(!st.open||st.step==='cut')return;sizeFrame();applyView();},350);}
  function kavBox(){return turf.bbox({type:'FeatureCollection',features:st.kav.map(function(k){return k.f;})});}
  function subjectCenter(){var b=kavBox();return L.latLng((b[1]+b[3])/2,(b[0]+b[2])/2);}
  function scaleValue(){
    var v=$('paScale').value;if(v!=='auto')return Number(v);
    var l=lay(),b=kavBox(),lat=(b[1]+b[3])/2,w=(b[2]-b[0])*111320*Math.cos(lat*Math.PI/180),h=(b[3]-b[1])*110574;
    for(var i=0;i<SCALES.length;i++){var s=SCALES[i];if(w<=l.mapW*s/1000*0.7&&h<=l.mapH*s/1000*0.78)return s;}
    return SCALES[SCALES.length-1];
  }
  function zoomFor(scale,lat,widthPx){
    var mpp=scale*0.0002645833333,z=Math.log(156543.03392*Math.cos(lat*Math.PI/180)/mpp)/Math.LN2;
    return widthPx?z-Math.log(lay().mapW*MM/widthPx)/Math.LN2:z;
  }
  function sizeFrame(){
    var l=lay(),wrap=$('paFrameWrap'),frame=$('paFrame'),ratio=l.mapW/l.mapH;
    // HP: tinggi pratinjau mengikuti lebar layar agar formulir mendapat ruang lebih.
    wrap.style.height=window.matchMedia('(max-width:820px)').matches?Math.round((wrap.clientWidth||300)/ratio)+'px':'';
    var ww=wrap.clientWidth||600,wh=wrap.clientHeight||400;
    var w=Math.min(ww,wh*ratio);frame.style.width=Math.floor(w)+'px';frame.style.height=Math.floor(w/ratio)+'px';
    if(st.map)st.map.invalidateSize();
  }
  function applyView(){
    if(!st.map||!st.kav.length)return;
    if(st.step==='cut'){
      // Langkah pecah bidang: bidang diperbesar memenuhi pratinjau agar garis potong mudah digambar.
      var bb=kavBox();st.map.fitBounds([[bb[1],bb[0]],[bb[3],bb[2]]],{padding:[28,28],animate:false});return;
    }
    var scale=scaleValue(),c=st.center||subjectCenter();
    st.map.setView(c,zoomFor(scale,c.lat,$('paMap').clientWidth||1),{animate:false});
    $('paBadge').textContent='Skala 1 : '+scale.toLocaleString('id-ID')+($('paScale').value==='auto'?' (otomatis)':'')+' • '+$('paPaper').value;
  }
  function labelPoint(f){
    var pt=null;
    try{var c=turf.centerOfMass(f);if(turf.booleanPointInPolygon(c,f))pt=c.geometry.coordinates;}catch(_e){}
    if(!pt){try{pt=turf.pointOnFeature(f).geometry.coordinates;}catch(_e2){var b=turf.bbox(f);pt=[(b[0]+b[2])/2,(b[1]+b[3])/2];}}
    return pt;
  }
  function kavLabel(k){var a=String(Math.round(k.area));return k.jenis==='jalan'?'Jalan\nL = ± '+a+' m2':k.jenis==='sungai'?'Sungai\nL = ± '+a+' m2':k.no+'\nL = ± '+a+' m2';}
  function lines(){var b=osmBox();if(!b)return {jalan:[],sungai:[]};var o=st.osm||{jalan:[],sungai:[]};return {jalan:($('paShpJalan').checked?localJalan(b):[]).concat(o.jalan),sungai:o.sungai};}
  /* ---------- Garis jalan/sungai tambahan (tampilan saja, tidak memotong bidang) ---------- */
  var UL={jalan:{color:'#ff1a1a',w:1.8,label:'Jalan'},sungai:{color:'#18d6e0',w:2.2,label:'Sungai'}};
  function fmtW(w){return String(Math.round(w*10)/10).replace('.',',');}
  function drawUlines(){
    if(!st.map||!st.groups)return;st.groups.ul.clearLayers();
    st.ulLayers=st.ulines.map(function(l){return L.polyline(l.pts,{color:UL[l.type].color,weight:l.w,opacity:1,interactive:false,className:'pa-ul-path'}).addTo(st.groups.ul);});
    renderUlList();
    if(st.editing)drawEdit();
  }
  function renderUlList(){
    var box=$('paUlList');if(!box)return;
    if(!st.ulines.length){box.innerHTML='<p class="pt-note" style="margin:0">Belum ada garis gambar sendiri.</p>';return;}
    var selLi=st.editing?st.editing.li:-1;
    box.innerHTML=st.ulines.map(function(l,i){return '<div class="pa-ul'+(i===selLi?' sel':'')+'"><i class="ln" style="background:'+UL[l.type].color+'"></i><small>'+(l.src==='auto'?'Otomatis':'Gambar')+'</small><select data-pa-ultype="'+i+'"><option value="jalan"'+(l.type==='jalan'?' selected':'')+'>Jalan</option><option value="sungai"'+(l.type==='sungai'?' selected':'')+'>Sungai</option></select>'+
      '<button type="button" data-pa-ulw="'+i+'" data-d="-1" aria-label="Perkecil">−</button><b>'+fmtW(l.w)+'</b><button type="button" data-pa-ulw="'+i+'" data-d="1" aria-label="Perbesar">+</button><button type="button" data-pa-uledit="'+i+'" title="Perbaiki titik garis" aria-label="Perbaiki titik garis"><i class="fas fa-project-diagram" aria-hidden="true"></i></button><button type="button" data-pa-uldel="'+i+'" title="Hapus garis" aria-label="Hapus garis"><i class="fas fa-trash-alt" aria-hidden="true"></i></button></div>';}).join('');
  }
  function stepW(w,d){return Math.max(0.6,Math.min(8,Math.round((w+d*0.4)*10)/10));}
  function drawDraw(){
    if(!st.map)return;if(!st.drawLayer)st.drawLayer=L.layerGroup().addTo(st.map);
    st.drawLayer.clearLayers();var d=st.drawing;if(!d)return;
    var c=UL[d.type].color;
    if(d.pts.length>1)L.polyline(d.pts,{color:c,weight:d.w,opacity:1,interactive:false}).addTo(st.drawLayer);
    d.pts.forEach(function(p){L.circleMarker(p,{radius:4,color:'#fff',weight:1.5,fillColor:c,fillOpacity:1,interactive:false}).addTo(st.drawLayer);});
    $('paDrawW').textContent=fmtW(d.w);
    shell.querySelectorAll('[data-pa-ltype]').forEach(function(b){b.classList.toggle('on',b.getAttribute('data-pa-ltype')===d.type);});
    $('paDrawUndo').disabled=!d.pts.length;$('paDrawDone').disabled=d.pts.length<2;
    $('paDrawMsg').textContent=d.pts.length<2?'Ketuk peta untuk menggambar garis '+UL[d.type].label.toLowerCase()+' (boleh di luar bidang). Minimal 2 titik.':'Tambah titik bila perlu, lalu tekan Selesai garis.';
  }
  function startDraw(){
    if(st.drawing){cancelDraw();return;}
    if(st.editing)stopEdit();
    var last=st.lastLtype||'jalan';
    st.drawing={pts:[],type:last,w:UL[last].w};
    if(st.cutPts.length){st.cutPts=[];if(typeof drawCut==='function')drawCut();}
    shell.classList.add('pa-drawing');$('paDrawBtn').classList.add('on');drawDraw();
  }
  function cancelDraw(){st.drawing=null;shell.classList.remove('pa-drawing');$('paDrawBtn').classList.remove('on');if(st.drawLayer)st.drawLayer.clearLayers();}
  function finishDraw(){
    var d=st.drawing;if(!d||d.pts.length<2)return;
    st.ulines.push({pts:d.pts.slice(),type:d.type,w:d.w});st.lastLtype=d.type;
    cancelDraw();drawUlines();toast('Garis '+UL[d.type].label.toLowerCase()+' ditambahkan.',2500);
  }
  /* ---------- Perbaiki titik (vertex) garis jalan/sungai ---------- */
  // Garis otomatis (SHP jaringan jalan KSB + OSM) di sekitar bidang disalin menjadi garis yang bisa disunting,
  // lalu sumber otomatisnya disembunyikan agar tidak tercetak dobel.
  function geomParts(g){return !g?[]:g.type==='LineString'?[g.coordinates]:g.type==='MultiLineString'?g.coordinates:[];}
  function convertAuto(waited){
    if(!st.map||!st.kav.length){toast('Pilih bidang terlebih dahulu.',3000);return;}
    if(!waited&&$('paOsm').checked&&!st.osm&&st.osmPromise){toast('Menunggu garis OpenStreetMap…',2500);st.osmPromise.then(function(){convertAuto(true);});return;}
    var ln=lines(),b=osmBox(),mb=st.map.getBounds().pad(0.3);
    var box=[Math.min(b[0],mb.getWest()),Math.min(b[1],mb.getSouth()),Math.max(b[2],mb.getEast()),Math.max(b[3],mb.getNorth())];
    var added=0;
    function take(list,type){list.forEach(function(g){var parts;try{parts=geomParts(turf.bboxClip({type:'Feature',properties:{},geometry:g},box).geometry);}catch(_e){parts=geomParts(g);}
      parts.forEach(function(cs){var pts=[];(cs||[]).forEach(function(p){var ll=L.latLng(p[1],p[0]),q=pts[pts.length-1];if(!q||!q.equals(ll))pts.push(ll);});if(pts.length<2)return;st.ulines.push({pts:pts,type:type,w:UL[type].w,src:'auto'});added++;});});}
    take(ln.jalan,'jalan');take(ln.sungai,'sungai');
    if(!added){toast('Tidak ada garis jalan/sungai otomatis di sekitar bidang. Gambar sendiri dengan tombol pensil.',4000);return;}
    $('paShpJalan').checked=false;$('paOsm').checked=false;st.osm=null;st.osmKey='';st.osmPromise=null;
    renderPreview();startEdit();
    toast(added+' garis otomatis kini bisa diperbaiki. Ketuk garis, lalu geser titiknya.',4500);
  }
  function startEdit(li){
    if(st.drawing)cancelDraw();
    if(!st.ulines.length){toast('Belum ada garis untuk diperbaiki. Tekan "Perbaiki titik garis otomatis" atau gambar dengan tombol pensil.',4500);return;}
    if(st.cutPts.length){st.cutPts=[];if(typeof drawCut==='function')drawCut();}
    st.editing={li:typeof li==='number'?li:-1,vi:-1};
    shell.classList.add('pa-editing');$('paEditBtn').classList.add('on');drawEdit();renderUlList();
  }
  function stopEdit(){st.editing=null;shell.classList.remove('pa-editing');$('paEditBtn').classList.remove('on');if(st.editLayer)st.editLayer.clearLayers();renderUlList();}
  function vxIcon(cls){var s=window.matchMedia&&window.matchMedia('(pointer:coarse)').matches?22:14;if(cls==='mid')s=Math.round(s*0.8);return L.divIcon({className:'pa-vx'+(cls?' '+cls:''),iconSize:[s,s],iconAnchor:[s/2,s/2]});}
  function drawEdit(){
    if(!st.map)return;if(!st.editLayer)st.editLayer=L.layerGroup().addTo(st.map);
    var E=st.editing;st.editLayer.clearLayers();if(!E)return;
    if(E.li>=st.ulines.length){E.li=-1;E.vi=-1;}
    var halo=null;
    st.ulines.forEach(function(l,i){
      if(i===E.li)halo=L.polyline(l.pts,{color:'#ffe600',weight:l.w+6,opacity:.6,interactive:false}).addTo(st.editLayer);
      // Sasaran ketuk lebar tak terlihat agar garis tipis mudah dipilih di HP.
      L.polyline(l.pts,{color:'#000',weight:20,opacity:0,bubblingMouseEvents:false}).on('click',function(ev){L.DomEvent.stop(ev);E.li=i;E.vi=-1;drawEdit();renderUlList();}).addTo(st.editLayer);
    });
    var l=st.ulines[E.li];
    if(l){
      var live=function(){if(halo)halo.setLatLngs(l.pts);var u=st.ulLayers&&st.ulLayers[E.li];if(u)u.setLatLngs(l.pts);};
      for(var j=0;j<l.pts.length-1;j++)(function(j){
        var a=l.pts[j],b=l.pts[j+1],m=L.marker([(a.lat+b.lat)/2,(a.lng+b.lng)/2],{draggable:true,icon:vxIcon('mid'),zIndexOffset:500,keyboard:false,title:'Geser atau ketuk untuk menambah titik'}).addTo(st.editLayer);
        var ins=false;
        m.on('dragstart',function(){l.pts.splice(j+1,0,m.getLatLng());ins=true;});
        m.on('drag',function(){if(ins){l.pts[j+1]=m.getLatLng();live();}});
        m.on('dragend',function(){E.vi=j+1;drawEdit();});
        m.on('click',function(){if(!ins){l.pts.splice(j+1,0,m.getLatLng());}E.vi=j+1;drawEdit();});
      })(j);
      l.pts.forEach(function(p,j){
        var m=L.marker(p,{draggable:true,icon:vxIcon(j===E.vi?'sel':''),zIndexOffset:j===E.vi?1000:800,keyboard:false,title:'Geser untuk memindahkan titik'}).addTo(st.editLayer);
        m.on('drag',function(){l.pts[j]=m.getLatLng();live();});
        m.on('dragend',function(){E.vi=j;drawEdit();});
        m.on('click',function(){E.vi=j;drawEdit();});
      });
    }
    var end=l&&(E.vi===0||E.vi===l.pts.length-1);
    $('paEditMsg').textContent=!l?'Ketuk garis jalan/sungai yang ingin diperbaiki.':E.vi<0?'Geser titik putih untuk memindahkan. Ketuk/geser titik samar di tengah ruas untuk menambah titik. Ketuk titik untuk memilihnya.':'Titik terpilih: geser untuk memindahkan atau tekan Hapus titik.'+(end?' Ketuk peta untuk memperpanjang garis dari ujung ini.':'');
    $('paEditDelPt').disabled=!l||E.vi<0;$('paEditDelLine').disabled=!l;
  }
  function editMapClick(e){
    var E=st.editing,l=st.ulines[E.li];
    if(l&&E.vi>=0&&(E.vi===0||E.vi===l.pts.length-1)){
      if(E.vi===0)l.pts.unshift(e.latlng);else{l.pts.push(e.latlng);E.vi=l.pts.length-1;}
      drawUlines();return;
    }
    E.li=-1;E.vi=-1;drawEdit();renderUlList();
  }
  function editDelPt(){
    var E=st.editing;if(!E)return;var l=st.ulines[E.li];if(!l||E.vi<0)return;
    l.pts.splice(E.vi,1);
    if(l.pts.length<2){st.ulines.splice(E.li,1);E.li=-1;E.vi=-1;toast('Garis dihapus karena tinggal satu titik.',2500);}
    else E.vi=Math.min(E.vi,l.pts.length-1);
    drawUlines();
  }
  function editDelLine(){var E=st.editing;if(!E||!st.ulines[E.li])return;st.ulines.splice(E.li,1);E.li=-1;E.vi=-1;drawUlines();toast('Garis dihapus.',2000);}
  function renderPreview(){
    if(!st.map)return;
    var g=st.groups;Object.keys(g).forEach(function(k){g[k].clearLayers();});
    $('paLegend').innerHTML='<span><i style="border:2px solid '+RED+'"></i>Tersedia</span><span><i style="border:2px solid '+RED+';background:repeating-linear-gradient(45deg,#1e6bff 0 1.5px,transparent 1.5px 4px)"></i>Tidak Tersedia</span><span><i class="ln" style="border-color:'+RED+'"></i>Jalan</span><span><i class="ln" style="border-color:#18d6e0"></i>Sungai</span>';
    if(!st.kav.length)return;
    var ln=lines();
    L.geoJSON(ln.sungai.map(function(x){return {type:'Feature',properties:{},geometry:x};}),{interactive:false,style:{color:'#18d6e0',weight:2,opacity:1}}).addTo(g.lines);
    L.geoJSON(ln.jalan.map(function(x){return {type:'Feature',properties:{},geometry:x};}),{interactive:false,style:{color:RED,weight:1.8,opacity:1}}).addTo(g.lines);
    drawUlines();
    st.kav.forEach(function(k){
      var s=kavStatus(k);
      if(k.jenis==='kavling'&&(s==='no'||(s==='part'&&k.hit))){L.geoJSON({type:'Feature',properties:{},geometry:s==='no'?k.f.geometry:k.hit},{interactive:false,style:{stroke:false,fillColor:'#1e6bff',fillOpacity:.45}}).addTo(g.hit);}
      L.geoJSON(k.f,{interactive:false,style:k.jenis==='sungai'?{color:'#0aa7b5',weight:2,opacity:1,fillColor:'#18d6e0',fillOpacity:.35,dashArray:'6 4',className:'pa-kav-path'}:{color:RED,weight:2.4,opacity:1,fill:false,dashArray:k.jenis==='jalan'?'6 4':null,className:'pa-kav-path'}}).addTo(g.kav);
      var p=labelPoint(k.f);
      L.marker([p[1],p[0]],{interactive:false,keyboard:false,icon:L.divIcon({className:'pa-lbl',html:'<span>'+esc(kavLabel(k)).replace('\n','<br>')+'</span>',iconSize:[0,0],iconAnchor:[0,0]})}).addTo(g.labels);
    });
  }
  var previewTimer=null;
  function ensureMap(){
    if(st.map)return st.map;
    var m=L.map('paMap',{zoomControl:false,attributionControl:false,zoomSnap:0,scrollWheelZoom:false,doubleClickZoom:false,touchZoom:false,boxZoom:false,keyboard:false,minZoom:6,maxZoom:23});
    st.map=m;st.groups={ul:L.layerGroup().addTo(m),lines:L.layerGroup().addTo(m),hit:L.layerGroup().addTo(m),kav:L.layerGroup().addTo(m),labels:L.layerGroup().addTo(m)};
    m.on('dragend',function(){st.center=m.getCenter();});
    m.on('click',function(e){if(st.drawing){st.drawing.pts.push(e.latlng);drawDraw();return;}if(st.editing){editMapClick(e);return;}if(st.step!=='cut'||!st.kav.length)return;st.cutPts.push(e.latlng);drawCut();});
    return m;
  }
  function switchBase(){
    var b=BASES[Number($('paBase').value)]||BASES[0];
    if(st.base)st.map.removeLayer(st.base);
    st.base=L.tileLayer(b.url,{maxZoom:23,maxNativeZoom:b.max}).addTo(st.map);
    if(st.base.bringToBack)st.base.bringToBack();
  }

  /* ---------- Buka / tutup ---------- */
  // Dibuka lewat kunci password (js/kunci-fitur.js).
  function open(geojson){
    if(!window.sobatKunci){toast('Kunci fitur tidak termuat. Muat ulang halaman.',4000);return;}
    window.sobatKunci.minta('Cetak Peta Analisis',function(){openNow(geojson);});
  }
  function openNow(geojson){
    st.selGeo=geojson||null;
    var p=prefs();
    $('paPemohon').value='';$('paTema').value=p.tema||TEMA[0];$('paDesaWord').value=p.desaWord||'Desa/Kel';$('paDesa').value='';$('paKec').value='';
    $('paTahun').value=String(new Date().getFullYear());$('paNomor').value='';$('paTanggalJudul').value=tanggalHariIni();
    $('paHak').value='';$('paGuna').value=p.guna||GUNA[0];$('paCatatan').value=p.catatan||CATATAN;$('paKeputusan').value='auto';
    $('paTgl').value=tanggalHariIni();$('paAnalis').value=p.analis||DEF.analis;$('paPemeriksa').value=p.pemeriksa||DEF.pemeriksa;
    $('paAn').value=p.an||DEF.an;$('paJabatan').value=p.jabatan||DEF.jabatan;$('paKantor').value=p.kantor||DEF.kantor;$('paPejabat').value=p.pejabat||DEF.pejabat;$('paNip').value=p.nip||DEF.nip;
    $('paPaper').value=PAPERS[p.paper]?p.paper:'A4';$('paLayoutMode').value=p.layoutMode==='fixed'?'fixed':'flex';$('paBase').value=p.base||'0';$('paScale').value='auto';
    if(p.factors)FACTORS.forEach(function(f){var c=shell.querySelector('[data-pa-factor="'+f.id+'"]');if(c&&Object.prototype.hasOwnProperty.call(p.factors,f.id))c.checked=!!p.factors[f.id];});
    st.edited={};st.villages=null;
    var list=exFeatures();
    $('paNibList').innerHTML=list.slice(0,5000).map(function(x){var n=exValue(x,'nib');return n?'<option value="'+esc(n)+'">':'';}).join('');
    shell.classList.add('open');shell.setAttribute('aria-hidden','false');document.body.classList.add('pa-open');st.open=true;
    st.hist=[];st.ulines=[];st.drawing=null;shell.classList.remove('pa-drawing');
    st.editing=null;shell.classList.remove('pa-editing');$('paEditBtn').classList.remove('on');if(st.editLayer)st.editLayer.clearLayers();$('paShpJalan').checked=true;
    setTimeout(function(){ensureMap();cancelDraw();drawUlines();sizeFrame();switchBase();st.step='cut';shell.classList.add('pa-cutting');$('paPrint').disabled=true;useSource('sel');},60);
  }
  function close(){shell.classList.remove('open');shell.setAttribute('aria-hidden','true');document.body.classList.remove('pa-open');st.open=false;st.token++;}

  shell.addEventListener('click',function(ev){
    if(ev.target===shell||ev.target.closest('[data-pa-close]')){close();return;}
    var s=ev.target.closest('[data-pa-src]');if(s){useSource(s.getAttribute('data-pa-src'));return;}
    var z=ev.target.closest('[data-pa-zoom]');
    if(z&&st.kav.length&&st.step==='cut'&&st.map){if(Number(z.getAttribute('data-pa-zoom'))>0)st.map.zoomIn(0.5);else st.map.zoomOut(0.5);return;}
    if(z&&st.kav.length){var cur=scaleValue(),i=SCALES.indexOf(cur),dir=Number(z.getAttribute('data-pa-zoom'));if(i<0)i=SCALES.length-1;var next=SCALES[Math.max(0,Math.min(SCALES.length-1,i-dir))];if(st.map)st.center=st.map.getCenter();$('paScale').value=String(next);applyView();}
  });
  document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&st.open)close();});
  $('paNibPick').addEventListener('change',function(){
    var v=this.value.trim();if(!v)return;
    var f=exFeatures().filter(function(x){return exValue(x,'nib')===v;})[0];
    if(!f){var d=v.replace(/\D/g,'');f=d&&exFeatures().filter(function(x){return exValue(x,'nib').replace(/\D/g,'').slice(-d.length)===d;})[0];}
    if(!f){toast('NIB '+v+' tidak ditemukan di SHP.',3500);return;}
    var e=explorer(),i=exFeatures().indexOf(f);if(e&&i>=0)e.select(i);st.selGeo=f;useNib(f);
  });
  $('paFilePick').addEventListener('click',function(){fileInput.click();});
  fileInput.addEventListener('change',function(){var f=this.files&&this.files[0];this.value='';if(f)handleFile(f);});
  $('paSplit').addEventListener('click',doSplit);
  $('paUnsplit').addEventListener('click',unsplit);
  $('paCutUndoPt').addEventListener('click',function(){st.cutPts.pop();drawCut();});
  $('paDrawBtn').addEventListener('click',function(ev){ev.stopPropagation();startDraw();});
  $('paDrawUndo').addEventListener('click',function(){if(st.drawing){st.drawing.pts.pop();drawDraw();}});
  $('paDrawDone').addEventListener('click',finishDraw);
  $('paDrawCancel').addEventListener('click',cancelDraw);
  $('paEditBtn').addEventListener('click',function(ev){ev.stopPropagation();if(st.editing)stopEdit();else startEdit();});
  $('paEditDelPt').addEventListener('click',editDelPt);
  $('paEditDelLine').addEventListener('click',editDelLine);
  $('paEditDone').addEventListener('click',stopEdit);
  $('paAutoEdit').addEventListener('click',function(){convertAuto(false);});
  $('paShpJalan').addEventListener('change',renderPreview);
  shell.querySelectorAll('[data-pa-ltype]').forEach(function(b){b.addEventListener('click',function(){if(!st.drawing)return;var t=b.getAttribute('data-pa-ltype');if(st.drawing.type!==t){st.drawing.type=t;st.drawing.w=UL[t].w;}drawDraw();});});
  shell.querySelectorAll('[data-pa-dw]').forEach(function(b){b.addEventListener('click',function(){if(!st.drawing)return;st.drawing.w=stepW(st.drawing.w,Number(b.getAttribute('data-pa-dw')));drawDraw();});});
  $('paUlList').addEventListener('click',function(ev){
    var w=ev.target.closest('[data-pa-ulw]'),del=ev.target.closest('[data-pa-uldel]'),ed=ev.target.closest('[data-pa-uledit]');
    if(ed){startEdit(Number(ed.getAttribute('data-pa-uledit')));return;}
    if(w){var l=st.ulines[Number(w.getAttribute('data-pa-ulw'))];if(l){l.w=stepW(l.w,Number(w.getAttribute('data-d')));drawUlines();}}
    if(del){st.ulines.splice(Number(del.getAttribute('data-pa-uldel')),1);if(st.editing){st.editing.li=-1;st.editing.vi=-1;}drawUlines();}
  });
  $('paUlList').addEventListener('change',function(ev){var t=ev.target.closest('[data-pa-ultype]');if(!t)return;var l=st.ulines[Number(t.getAttribute('data-pa-ultype'))];if(l){l.type=t.value;drawUlines();}});
  shell.querySelectorAll('[data-pa-cutmode]').forEach(function(b){b.addEventListener('click',function(){setCutMode(b.getAttribute('data-pa-cutmode'));});});
  $('paTgtSwap').addEventListener('click',function(){st.tgtSide=-st.tgtSide;drawCut();});
  ['paTarget','paStripW'].forEach(function(id){$(id).addEventListener('input',drawCut);});
  ['paTgtMethod','paStripType'].forEach(function(id){$(id).addEventListener('change',drawCut);});
  $('paCutDo').addEventListener('click',performCut);
  $('paCutUndo').addEventListener('click',undoCut);
  $('paCutDone').addEventListener('click',finishCut);
  $('paCutAgain').addEventListener('click',function(){setStep('cut');});
  $('paLuasAcuan').addEventListener('change',function(ev){var r=ev.target.closest('input[name="paAcuan"]');if(!r||!st.origin)return;setAcuan(r.value);st.tgt=null;analyse();toast('Acuan luas: '+(st.acuan==='tertulis'?'luas tertulis (LUASTERTUL)':'luas peta hitungan SOBAT TARU')+'. Luas bidang '+num(totalArea())+' m².',3500);});
  $('paScale').addEventListener('change',applyView);
  $('paLayoutMode').addEventListener('change',function(){flexCache.key='';sizeFrame();applyView();});
  ['paDasar','paPert','paKes','paHak','paGuna','paArahan','paCatatan'].forEach(function(id){$(id).addEventListener('input',refreshFlex);});
  $('paPaper').addEventListener('change',function(){sizeFrame();applyView();});
  $('paBase').addEventListener('change',switchBase);
  $('paOsm').addEventListener('change',function(){st.osmKey='';st.osmPromise=null;fetchOsm();renderPreview();});
  $('paPola').addEventListener('change',function(){st.edited.pola=true;regenAll(false);});
  $('paKeputusan').addEventListener('change',function(){delete st.edited.kes;regenAll(false);});
  $('paGuna').addEventListener('input',function(){if(!st.edited.kes)$('paKes').value=st.kav.length?autoKes().join('\n'):'';});
  [['paArahan','arahan'],['paDasar','dasar'],['paPert','pert'],['paKes','kes'],['paDesa','desa'],['paKec','kec']].forEach(function(p){$(p[0]).addEventListener('input',function(){st.edited[p[1]]=true;if(p[1]!=='desa'&&p[1]!=='kec')$('paTextNote').textContent='Sebagian disunting manual.';});});
  $('paRegen').addEventListener('click',function(){regenAll(true);});
  window.addEventListener('resize',function(){if(st.open&&st.map){sizeFrame();applyView();}});

  /* ---------- Cetak ---------- */
  function scaleBar(scale,maxMm){
    var maxM=maxMm*scale/1000,opts=[2,4,5,10,20,25,40,50,100,200,250,400,500,1000,2000],total=opts[0];
    opts.forEach(function(v){if(v<=maxM)total=v;});
    return {total:total,widthMm:total*1000/scale};
  }
  var kecCache=null;
  function kecamatanOutline(){
    if(kecCache)return kecCache;
    var out=[];try{if(window.layer_BatasKecamatanKSB)window.layer_BatasKecamatanKSB.eachLayer(function(l){var f=l.feature||l.toGeoJSON();if(!f||!f.geometry)return;var s=f;try{s=turf.simplify(f,{tolerance:0.0006,highQuality:false});}catch(_e){}var lp=null;try{lp=turf.pointOnFeature(f).geometry.coordinates;}catch(_e3){}out.push({type:'Feature',properties:{name:String((f.properties||{}).KECAMATAN||'').replace(/^Kec(amatan)?\.?\s*/i,''),lp:lp},geometry:s.geometry});});}catch(_e2){}
    kecCache=out;return out;
  }
  function insetBounds(){
    var c=subjectCenter(),pt=turf.point([c.lng,c.lat]),box=null;
    kecamatanOutline().some(function(k){try{if(turf.booleanPointInPolygon(pt,k)){box=turf.bbox(k);return true;}}catch(_e){}return false;});
    if(!box)box=[c.lng-0.05,c.lat-0.04,c.lng+0.05,c.lat+0.04];
    // Bidang tetap dekat pusat inset agar konteks kecamatan sekitar ikut terlihat.
    var hw=Math.max(c.lng-box[0],box[2]-c.lng,0.03),hh=Math.max(c.lat-box[1],box[3]-c.lat,0.025);
    return [[c.lat-hh*0.75,c.lng-hw*0.75],[c.lat+hh*0.75,c.lng+hw*0.75]];
  }
  function collectPayload(){
    var l=lay(),scale=scaleValue(),c=st.center||subjectCenter(),zoom=zoomFor(scale,c.lat,0),ln=lines(),ks=kavlings();
    var desa=$('paDesa').value.trim(),kec=$('paKec').value.trim();
    var lokasi=[desa?$('paDesaWord').value+' '+desa:'',kec?'Kecamatan '+kec:'','Kabupaten Sumbawa Barat'].filter(Boolean).join(' ');
    var T=totalArea(),lsd=lsdArea(),fas=fasumArea();
    function list(id){return $(id).value.split('\n').map(function(s){return s.trim().replace(/^([a-z]|\d+)[\.\)]\s+/i,'');}).filter(Boolean);}
    return {
      style:window.sobatPaLayoutStyle||'rapi',layout:l,paper:$('paPaper').value,center:[c.lat,c.lng],zoom:zoom,scale:scale,bar:scaleBar(scale,l.mapW*0.16),
      base:BASES[Number($('paBase').value)]||BASES[0],
      kav:st.kav.map(function(k){var s=kavStatus(k);return {g:k.f.geometry,p:labelPoint(k.f),t:kavLabel(k),jenis:k.jenis,hit:k.jenis!=='kavling'?null:s==='no'?k.f.geometry:s==='part'?k.hit:null};}),
      jalan:ln.jalan,sungai:ln.sungai,
      ulines:st.ulines.map(function(l){return {type:l.type,w:l.w,color:UL[l.type].color,c:l.pts.map(function(p){return [p.lat,p.lng];})};}),
      kec:kecamatanOutline(),insetBounds:insetBounds(),subjCenter:[subjectCenter().lat,subjectCenter().lng],
      head:{pemohon:$('paPemohon').value.trim().toUpperCase(),luas:num(T)},
      title:{tema:$('paTema').value.trim().toUpperCase(),lokasi:lokasi,tahun:$('paTahun').value.trim(),nomor:$('paNomor').value.trim(),tanggal:$('paTanggalJudul').value.trim()},
      info:[['SHM/Nibel Nomor',$('paHak').value.trim()||'-'],['Penggunaan',$('paGuna').value.trim()||'-'],['Arahan Fungsi Kawasan RTRW/RDTR',$('paArahan').value.trim()||'-'],['Lahan Fasilitas Umum (Jalan)',fas>=1?'± '+num(fas)+' m2':'-'],['Lahan Sawah Dilindungi (LSD)',lsd>=1?'± '+num(lsd)+' m2':'-'],['Jumlah Kavling',String(ks.length)]],
      catatan:$('paCatatan').value.trim(),
      dasar:list('paDasar'),pert:list('paPert'),kes:list('paKes'),
      foot:{tgl:$('paTgl').value.trim(),analis:$('paAnalis').value.trim(),pemeriksa:$('paPemeriksa').value.trim()},
      sign:{an:$('paAn').value.trim(),jabatan:$('paJabatan').value.trim(),kantor:$('paKantor').value.trim(),nama:$('paPejabat').value.trim(),nip:fmtNip($('paNip').value)},
      filename:['PETA_ANALISIS',fileToken($('paPemohon').value)||'TANPA_NAMA',fileToken(desa),$('paPaper').value].filter(Boolean).join('_')
    };
  }

  function sheetCss(R){
    var L0=R.layout,k=L0.k;
    function mm(v){return (v).toFixed(2)+'mm';}function sm(v){return mm(v*k);}function pt(v){return (v*k).toFixed(2)+'pt';}
    var B='.35mm solid #000';
    return '@page{size:'+L0.pw+'mm '+L0.ph+'mm;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;color:#000;font-family:Arial,Helvetica,sans-serif}'+
      '.sheet{position:relative;width:'+L0.pw+'mm;height:'+L0.ph+'mm;padding:'+mm(L0.pad)+';overflow:hidden;background:#fff}'+
      '.top{border:'+B+';height:'+mm(L0.head+L0.title+L0.mapH+L0.mid)+';display:flex;flex-direction:column}'+
      '.hd{flex:0 0 '+mm(L0.head)+';display:flex;align-items:center;justify-content:space-between;padding:0 '+sm(2)+';border-bottom:'+B+';font-size:'+pt(11)+'}.hd .nm b{font-weight:400;margin-left:'+sm(2.5)+'}.hd .ls{min-width:'+sm(48)+';display:flex;justify-content:space-between;gap:'+sm(3)+'}'+
      '.tt{position:relative;flex:0 0 '+mm(L0.title)+';border-bottom:'+B+';text-align:center;padding-top:'+sm(2.2)+';line-height:1.18}.tt .t1{font-weight:700;font-size:'+pt(13)+'}.tt .t2{font-size:'+pt(10.5)+'}'+
      '.tt .nt{position:absolute;left:'+sm(60)+';bottom:'+sm(1.4)+';text-align:left;font-size:'+pt(9.5)+';line-height:1.25}.tt .nt td{padding:0 '+sm(1)+' 0 0;vertical-align:top}'+
      '.mapbox{position:relative;flex:0 0 '+mm(L0.mapH)+';border-bottom:'+B+';overflow:hidden;background:#fff}.map{position:absolute;inset:'+sm(5)+';background:#e9efe9;outline:'+sm(.9)+' solid #000;outline-offset:0!important}'+
      '.edge{position:absolute;z-index:600;font-size:'+pt(6)+';white-space:nowrap;color:#000;line-height:1}.edge.t{transform:translate(-50%,-100%)}.edge.b{transform:translateX(-50%)}.edge.l{transform:translate(-50%,-50%) rotate(-90deg)}.edge.r{transform:translate(-50%,-50%) rotate(90deg)}'+
      '.gl{position:absolute;z-index:590;background:rgba(255,255,255,.38);pointer-events:none}.tk{position:absolute;z-index:600;background:#000;pointer-events:none}'+
      '.carto{position:absolute;z-index:650;right:'+sm(9)+';top:'+sm(9.5)+';text-align:center}.carto .rose{position:relative;width:'+sm(15)+';height:'+sm(15)+';margin:0 auto}.carto .rose img{position:absolute;inset:'+sm(2)+';width:'+sm(11)+';height:'+sm(11)+';filter:drop-shadow(0 0 .5mm #fff)}.carto .rose span{position:absolute;font-size:'+pt(6)+';font-weight:700;color:#000;text-shadow:0 0 1px #fff,0 0 2px #fff,0 0 3px #fff}'+
      '.carto .sk{margin-top:'+sm(1.2)+';font-size:'+pt(9.5)+';color:#000;text-shadow:0 0 1px #fff,0 0 2px #fff,0 0 3px #fff,0 0 4px #fff;white-space:nowrap}.carto svg{display:block;margin:'+sm(.6)+' auto 0}'+
      '.lbl{background:none;border:0}.lbl span{position:absolute;left:0;top:0;transform:translate(-50%,-50%);color:#ffe600;font:400 '+pt(7.8)+'/1.15 Arial,sans-serif;white-space:nowrap;text-align:center;-webkit-text-stroke:.35mm rgba(0,0,0,.45);paint-order:stroke fill;pointer-events:none}'+
      '.mid{flex:1 1 auto;display:flex;min-height:0}.lc{flex:0 0 '+mm(L0.left)+';border-right:'+B+';display:flex;flex-direction:column;min-height:0}.rc{flex:1 1 auto;min-width:0;padding:'+sm(4)+' '+sm(2.5)+' '+sm(2)+' '+sm(2.5)+';font-size:'+pt(7.2)+';line-height:1.32;overflow:hidden}'+
      '.ket{flex:0 0 '+sm(13)+';border-bottom:'+B+';display:grid;grid-template-columns:'+sm(13)+' 1fr 1fr;align-items:center;padding:'+sm(1)+' '+sm(1.5)+';font-size:'+pt(7.4)+';row-gap:'+sm(1)+'}.ket .h{grid-row:1 / span 2;font-weight:700;align-self:start;padding-top:'+sm(.5)+'}.ket div{display:flex;align-items:center;gap:'+sm(2)+'}.ket svg{flex:0 0 auto}'+
      '.info{flex:0 0 '+sm(26)+';border-bottom:'+B+';padding:'+sm(1.6)+' '+sm(1.5)+';font-size:'+pt(6.9)+';line-height:1.18;overflow:hidden}.info table{border-collapse:collapse;width:100%}.info td{padding:0;vertical-align:top}.info td.k{width:'+sm(36)+'}.info td.c{width:'+sm(3.5)+'}'+
      '.cat{flex:0 0 '+sm(9)+';border-bottom:'+B+';padding:'+sm(1)+' '+sm(1.5)+';font-size:'+pt(6.9)+';font-weight:700;font-style:italic;line-height:1.2;overflow:hidden}'+
      '.ins-h{flex:0 0 '+sm(7)+';border-bottom:'+B+';display:flex;align-items:center;justify-content:center;font-weight:700;font-size:'+pt(8.4)+'}'+
      '.inset{position:relative;flex:1 1 auto;min-height:0;overflow:hidden}.inset-map{position:absolute;inset:0;background:#1d3a4a}'+
      '.kecl{background:none;border:0}.kecl span{position:absolute;left:0;top:0;transform:translate(-50%,-50%);color:#fff;font:700 '+pt(4.6)+' Arial,sans-serif;white-space:nowrap;-webkit-text-stroke:1.4px rgba(0,0,0,.6);paint-order:stroke fill}'+
      '.callout{position:absolute;z-index:700;left:'+sm(7)+';top:'+sm(4)+';padding:'+sm(1.2)+' '+sm(2.2)+';background:#ffffbe;border:.3mm solid #000;font-weight:700;font-size:'+pt(8.4)+'}.leader{position:absolute;inset:0;z-index:690;pointer-events:none}'+
      '.rc .sec{font-weight:400;margin:0 0 '+sm(1.6)+'}.rc ol{margin:'+sm(.6)+' 0 '+sm(2.4)+';padding-left:'+sm(5.5)+'}.rc ol.al{list-style:lower-alpha}.rc li{margin:0 0 '+sm(1)+';padding-left:'+sm(.8)+'}.rc p{margin:0 0 '+sm(1)+';padding-left:'+sm(2.5)+'}'+
      '.foot{margin-top:'+mm(L0.gap)+';height:'+mm(L0.foot)+';border:'+B+';display:flex}.fl{flex:0 0 49%;border-right:'+B+';padding:'+sm(3)+' '+sm(2)+';font-size:'+pt(9.5)+';line-height:1.55}.fl table{border-collapse:collapse}.fl td{padding:0;vertical-align:top}.fl td.k{width:'+sm(34)+'}.fl td.c{width:'+sm(4)+'}'+
      '.fr{flex:1 1 auto;display:flex;flex-direction:column;justify-content:space-between;text-align:center;padding:'+sm(3)+' '+sm(2)+' '+sm(2)+';font-size:'+pt(9.5)+';line-height:1.35}'+
      '.leaflet-control-attribution{display:none}.screen-bar{display:none}'+
      '@media screen{html{background:#dfe6e3}body{width:'+L0.pw+'mm;margin:0 auto}.sheet{margin:0 0 6mm;box-shadow:0 8px 30px rgba(0,0,0,.18)}.screen-bar{position:sticky;top:0;z-index:2000;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 16px;background:#0b4f44;color:#fff;font:13px Arial,sans-serif}.screen-bar button{flex:0 0 auto;padding:8px 14px;border:0;border-radius:8px;background:#fff;color:#0b4f44;font-weight:700;cursor:pointer}}'+
      '@media print{.screen-bar{display:none!important}.sheet{margin:0;box-shadow:none}}'+(R.style==='rapi'?rapiCss(R):'');
  }
  // Draf tata letak "rapi": item sama, susunan dan tipografi diseragamkan.
  function rapiCss(R){
    var L0=R.layout,k=L0.k;
    function mm(v){return (v).toFixed(2)+'mm';}function sm(v){return mm(v*k);}function pt(v){return (v*k).toFixed(2)+'pt';}
    var B='.35mm solid #000',b='.25mm solid #000',G='#e8e8e8',O='.5mm solid #000',T='.25mm solid #000';
    return '.top{height:'+mm(L0.head+L0.title+L0.mapH+L0.mid+L0.gap)+'}.foot{margin-top:0;border-top:0}'+
      '.hd{font-size:'+pt(10)+'}.hd b{font-weight:700!important;margin-left:'+sm(1.5)+'!important}.hd .ls{min-width:0;justify-content:flex-end;gap:'+sm(1.5)+'}'+
      '.tt{display:flex;flex-direction:column;padding-top:0}.tt .tc{flex:1 1 auto;display:flex;flex-direction:column;justify-content:center;line-height:1.25}.tt .t1{font-size:'+pt(12.5)+';letter-spacing:.02em}.tt .t2{font-size:'+pt(10)+'}'+
      '.tt .nt2{flex:0 0 '+sm(6.5)+';display:grid;grid-template-columns:1fr 1fr;border-top:'+b+';font-size:'+pt(8.6)+';text-align:left}.tt .nt2 div{display:flex;align-items:center;padding:0 '+sm(2)+';gap:'+sm(1.5)+'}.tt .nt2 div+div{border-left:'+b+'}.tt .nt2 span{min-width:'+sm(14)+'}'+
      '.hbar,.ins-h{flex:0 0 '+sm(6)+';height:'+sm(6)+';display:flex;align-items:center;justify-content:flex-start;margin:0;padding:0 '+sm(2)+';background:'+G+';border-bottom:'+b+';font-weight:700;font-size:'+pt(7.8)+';line-height:1;letter-spacing:.03em;text-align:left;white-space:nowrap;overflow:hidden}'+
      '.ket{flex:0 0 auto;display:block;padding:0;border-bottom:'+b+'}.info{border-bottom:'+b+'}.cat{border-bottom:'+b+'}.ket .g{display:grid;grid-template-columns:1fr 1fr;row-gap:'+sm(1.2)+';column-gap:'+sm(3)+';padding:'+sm(1.6)+' '+sm(3)+';font-size:'+pt(7.4)+'}.ket .g div{display:flex;align-items:center;gap:'+sm(2)+'}'+
      '.info{flex:1 1 auto;padding:'+sm(1.8)+' '+sm(2.5)+';font-size:'+pt(7.2)+';line-height:1.3}.info td.k{width:'+sm(40)+'}.info tr td{padding-bottom:'+sm(.5)+'}'+
      '.cat{flex:0 0 auto;padding:'+sm(1.5)+' '+sm(2.5)+';font-size:'+pt(6.9)+'}'+
      '.inset{flex:0 0 '+sm(46)+'}'+
      '.rc{padding:0;font-size:'+pt(7.2)+';line-height:1.36;display:flex;flex-direction:column}.rc .hbar{margin:0}.rc .body{padding:'+sm(2)+' '+sm(3)+' '+sm(1)+';text-align:justify}.rc .body+.hbar{border-top:'+b+'}'+
      '.rc p{padding-left:0;margin:0 0 '+sm(.8)+'}.rc ol{margin:0 0 '+sm(2)+';padding-left:'+sm(5)+'}.rc li{margin:0 0 '+sm(.8)+'}'+
      '.fl{flex:0 0 '+mm(L0.left)+';display:block;padding:'+sm(3)+' '+sm(3)+';font-size:'+pt(8.6)+'}.fl td.k{width:'+sm(25)+'}.fl td{white-space:nowrap}'+
      // Dua ketebalan saja: bingkai luar dan bingkai peta 0,5 mm; semua garis pemisah di dalam 0,25 mm.
      '.top{border:'+O+';border-bottom:0}.foot{border:'+O+';border-top:'+T+'}.hd,.tt,.mapbox{border-bottom:'+T+'}.lc,.fl{border-right:'+T+'}'+
      '.ket,.info,.cat,.hbar,.ins-h{border-bottom:'+T+'}.tt .nt2{border-top:'+T+'}.tt .nt2 div+div{border-left:'+T+'}.rc .body+.hbar{border-top:'+T+'}.map{outline-width:.5mm}'+
      // Tata letak fleksibel: peta lokasi mengisi sisa tinggi kolom kiri (minimal '+INSET_MIN+' mm).
      (L0.flex?'.info{flex:0 0 auto}.inset{flex:1 1 auto;min-height:'+sm(INSET_MIN)+'}':'')+
      // Kotak putih di belakang mata angin dan skala.
      '.carto{right:'+sm(8)+';top:'+sm(8)+';background:#fff;border:'+T+';padding:'+sm(1.5)+' '+sm(3)+' '+sm(1.2)+'}.carto .rose img{filter:none}.carto .rose span,.carto .sk{text-shadow:none}.carto svg g{stroke:none}'+
      '.fr{justify-content:flex-start;padding:'+sm(3)+' '+sm(2)+' '+sm(3)+';font-size:'+pt(9)+'}.fr .sgn{margin-top:auto}.fr .nm2{font-weight:700;text-decoration:underline}';
  }

  // Dijalankan di tab cetak.
  function sheetMain(R){
    function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
    function utm(lon,lat){var a=6378137,f=1/298.257223563,e2=f*(2-f),ep2=e2/(1-e2),k0=.9996,phi=lat*Math.PI/180,l=(lon-117)*Math.PI/180,N=a/Math.sqrt(1-e2*Math.sin(phi)*Math.sin(phi)),T=Math.tan(phi)*Math.tan(phi),C=ep2*Math.cos(phi)*Math.cos(phi),A=Math.cos(phi)*l,M=a*((1-e2/4-3*e2*e2/64-5*e2*e2*e2/256)*phi-(3*e2/8+3*e2*e2/32+45*e2*e2*e2/1024)*Math.sin(2*phi)+(15*e2*e2/256+45*e2*e2*e2/1024)*Math.sin(4*phi)-(35*e2*e2*e2/3072)*Math.sin(6*phi));
      return [k0*N*(A+(1-T+C)*Math.pow(A,3)/6+(5-18*T+T*T+72*C-58*ep2)*Math.pow(A,5)/120)+500000,k0*(M+N*Math.tan(phi)*(A*A/2+(5-T+9*C+4*C*C)*Math.pow(A,4)/24+(61-58*T+T*T+600*C-330*ep2)*Math.pow(A,6)/720))+10000000];}
    var started=false;
    function start(){
      if(started)return;started=true;document.title=R.filename;
      var btn=document.querySelector('.screen-bar button');if(btn)btn.addEventListener('click',function(){window.print();});
      // Teks panjang dikecilkan sampai muat, tidak dipotong.
      ['.rc','.info','.cat'].forEach(function(sel){var box=document.querySelector(sel);if(!box)return;var f=parseFloat(getComputedStyle(box).fontSize)||10,min=f*.6,guard=0;while(box.scrollHeight>box.clientHeight+1&&f>min&&guard++<40){f*=.96;box.style.fontSize=f+'px';}});
      var pending=2;
      function done(){pending--;if(pending<=0)setTimeout(function(){window.focus();window.print();},800);}
      var el=document.querySelector('.map'),box=document.querySelector('.mapbox');
      var map=L.map(el,{zoomControl:false,attributionControl:false,zoomSnap:0,fadeAnimation:false,zoomAnimation:false,markerZoomAnimation:false,inertia:false,dragging:false,scrollWheelZoom:false,maxZoom:23});
      map.setView(R.center,R.zoom,{animate:false});
      var tiles=L.tileLayer(R.base.url,{maxZoom:23,maxNativeZoom:R.base.max}).addTo(map);
      function feats(list){return list.map(function(g){return {type:'Feature',properties:{},geometry:g};});}
      L.geoJSON(feats(R.sungai),{interactive:false,smoothFactor:0,style:{color:'#18d6e0',weight:2.2,opacity:1}}).addTo(map);
      L.geoJSON(feats(R.jalan),{interactive:false,smoothFactor:0,style:{color:'#ff1a1a',weight:1.8,opacity:1}}).addTo(map);
      (R.ulines||[]).forEach(function(l){L.polyline(l.c,{color:l.color,weight:l.w,opacity:1,interactive:false,smoothFactor:0}).addTo(map);});
      var hits=L.geoJSON(feats(R.kav.filter(function(k){return k.hit;}).map(function(k){return k.hit;})),{interactive:false,smoothFactor:0,style:{stroke:false,fill:true,fillColor:'#1e6bff',fillOpacity:1}}).addTo(map);
      L.geoJSON(R.kav.map(function(k){return {type:'Feature',properties:{j:k.jenis},geometry:k.g};}),{interactive:false,smoothFactor:0,style:function(f){if(f.properties.j==='sungai')return {color:'#0aa7b5',weight:2,opacity:1,fill:true,fillColor:'#18d6e0',fillOpacity:.4,dashArray:'7 4'};return {color:'#ff1a1a',weight:2.2,opacity:1,fill:false,dashArray:f.properties.j==='jalan'?'7 4':null};}}).addTo(map);
      // Arsir biru diagonal untuk bagian Tidak Tersedia.
      var svg=map.getPanes().overlayPane.querySelector('svg');
      if(svg){var ns='http://www.w3.org/2000/svg',defs=document.createElementNS(ns,'defs'),pat=document.createElementNS(ns,'pattern');pat.setAttribute('id','hatchTT');pat.setAttribute('patternUnits','userSpaceOnUse');pat.setAttribute('width','6');pat.setAttribute('height','6');pat.setAttribute('patternTransform','rotate(45)');
        var ln=document.createElementNS(ns,'line');ln.setAttribute('x1','0');ln.setAttribute('y1','0');ln.setAttribute('x2','0');ln.setAttribute('y2','6');ln.setAttribute('stroke','#1e6bff');ln.setAttribute('stroke-width','1.6');pat.appendChild(ln);defs.appendChild(pat);svg.insertBefore(defs,svg.firstChild);
        hits.eachLayer(function(l){if(l._path)l._path.setAttribute('fill','url(#hatchTT)');});}
      R.kav.forEach(function(k){L.marker([k.p[1],k.p[0]],{interactive:false,keyboard:false,icon:L.divIcon({className:'lbl',html:'<span>'+esc(k.t).replace('\n','<br>')+'</span>',iconSize:[0,0],iconAnchor:[0,0]})}).addTo(map);});
      // Grid UTM Zona 50S pada tepi peta.
      var size=map.getSize(),b=map.getBounds(),W=b.getWest(),E=b.getEast(),S=b.getSouth(),N=b.getNorth(),midLat=(S+N)/2,midLon=(W+E)/2;
      var c0=utm(W,midLat),c1=utm(E,midLat),span=Math.max(c1[0]-c0[0],1),opts=[10,20,25,50,100,200,250,500,1000,2000,5000],sN=utm(midLon,S)[1],nN=utm(midLon,N)[1],spanY=Math.max(nN-sN,1),ms=0;
      // Interval grid sama untuk kedua arah; dipilih agar garis mendatar minimal 2 dan garis tegak tidak terlalu rapat.
      for(var i=0;i<opts.length;i++){if(span/opts[i]<=6&&spanY/opts[i]>=2){ms=opts[i];break;}}
      if(!ms)for(var i2=0;i2<opts.length;i2++){if(span/opts[i2]<=8){ms=opts[i2];break;}}
      if(!ms)ms=opts[opts.length-1];
      function lonForE(e){var lo=W-.01,hi=E+.01;for(var q=0;q<44;q++){var m=(lo+hi)/2;if(utm(m,midLat)[0]<e)lo=m;else hi=m;}return (lo+hi)/2;}
      function latForN(nv){var lo=S-.01,hi=N+.01;for(var q=0;q<44;q++){var m=(lo+hi)/2;if(utm(midLon,m)[1]<nv)lo=m;else hi=m;}return (lo+hi)/2;}
      // Label koordinat di luar bingkai (margin putih), garis grid tipis di dalam peta.
      var ox=el.offsetLeft,oy=el.offsetTop,gap=(parseFloat(getComputedStyle(el).outlineWidth)||3)+Math.max(3,ox*.12)+ox*.06;
      function add(cls,text,left,top){var n=document.createElement('span');n.className='edge '+cls;n.textContent=text;if(left!=null)n.style.left=left+'px';if(top!=null)n.style.top=top+'px';box.appendChild(n);}
      function gl(l,t,w,h){var n=document.createElement('i');n.className='gl';n.style.left=l+'px';n.style.top=t+'px';n.style.width=w+'px';n.style.height=h+'px';box.appendChild(n);}
      function fmt(v){return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g,'.');}
      var ow=parseFloat(getComputedStyle(el).outlineWidth)||2,tk=Math.max(3,ox*.12);
      function tick(l,t,w,h){var n=document.createElement('i');n.className='tk';n.style.left=l+'px';n.style.top=t+'px';n.style.width=w+'px';n.style.height=h+'px';box.appendChild(n);}
      for(var e=Math.ceil(c0[0]/ms)*ms;e<=c1[0];e+=ms){var px=map.latLngToContainerPoint([midLat,lonForE(e)]).x;if(px<25||px>size.x-25)continue;var lab=fmt(e)+' mT';add('t',lab,ox+px,oy-gap);add('b',lab,ox+px,oy+size.y+gap);gl(ox+px-.3,oy,0.6,size.y);tick(ox+px-.4,oy-ow-tk,0.8,tk);tick(ox+px-.4,oy+size.y+ow,0.8,tk);}
      var nms=ms;
      for(var nn=Math.ceil(sN/nms)*nms;nn<=nN;nn+=nms){var py=map.latLngToContainerPoint([latForN(nn),midLon]).y;if(py<25||py>size.y-25)continue;var labn=fmt(nn)+' mU';add('l',labn,ox/2-tk/2,oy+py);add('r',labn,ox+size.x+ox/2+tk/2,oy+py);gl(ox,oy+py-.3,size.x,0.6);tick(ox-ow-tk,oy+py-.4,tk,0.8);tick(ox+size.x+ow,oy+py-.4,tk,0.8);}
      tiles.on('load',function(){setTimeout(once1,300);});setTimeout(once1,9000);
      var d1=false;function once1(){if(d1)return;d1=true;done();}
      // Peta lokasi bidang dimohonkan (inset).
      var inEl=document.querySelector('.inset-map'),d2=false;function once2(){if(d2)return;d2=true;done();}
      if(inEl){
        var im=L.map(inEl,{zoomControl:false,attributionControl:false,zoomSnap:0,dragging:false,scrollWheelZoom:false,fadeAnimation:false,zoomAnimation:false,maxZoom:18});
        im.fitBounds(R.insetBounds,{animate:false,padding:[0,0]});
        var it=L.tileLayer(R.base.url,{maxZoom:18,maxNativeZoom:R.base.max}).addTo(im);
        L.geoJSON(R.kec,{interactive:false,style:{color:'#ffffff',weight:.9,opacity:.85,fill:false}}).addTo(im);
        var ib=im.getBounds();
        R.kec.forEach(function(k){var p=k.properties.lp;if(!p||!k.properties.name)return;if(!ib.pad(-.08).contains([p[1],p[0]]))return;L.marker([p[1],p[0]],{interactive:false,keyboard:false,icon:L.divIcon({className:'kecl',html:'<span>Kec. '+esc(k.properties.name)+'</span>',iconSize:[0,0],iconAnchor:[0,0]})}).addTo(im);});
        L.circleMarker(R.subjCenter,{radius:3.4,color:'#ff1a1a',weight:1.6,fillColor:'#ffe600',fillOpacity:1}).addTo(im);
        var ins=document.querySelector('.inset'),co=ins.querySelector('.callout'),pp=im.latLngToContainerPoint(R.subjCenter),cr=co.getBoundingClientRect(),ir=ins.getBoundingClientRect();
        // Kotak keterangan dipindah ke sisi yang berlawanan bila bidang berada di kiri atas.
        if(pp.x<cr.right-ir.left+10&&pp.y<cr.bottom-ir.top+20){co.style.left='auto';co.style.right=(ir.right-cr.right+0)+'px';cr=co.getBoundingClientRect();}
        var sx=(cr.left+cr.right)/2-ir.left,sy=cr.bottom-ir.top;
        var lsvg='<svg class="leader" width="'+ir.width+'" height="'+ir.height+'"><line x1="'+sx+'" y1="'+sy+'" x2="'+pp.x+'" y2="'+pp.y+'" stroke="#ffffff" stroke-width="1.1"/></svg>';
        ins.insertAdjacentHTML('beforeend',lsvg);
        it.on('load',function(){setTimeout(once2,300);});setTimeout(once2,9000);
      }else once2();
    }
    if(document.readyState==='complete')start();else window.addEventListener('load',start);
  }

  function rich(t){return esc(t).replace(/\*\*(.+?)\*\*/g,'<b>$1</b>');}
  function sheetHtml(R){
    var u=function(p){return new URL(p,location.href).href;},k=R.layout.k,bar=R.bar,bw=bar.widthMm;
    var barSvg='<svg width="'+(bw+6)+'mm" height="6mm" viewBox="0 0 '+(bw+6)+' 6"><rect x="3" y="1.2" width="'+(bw/2).toFixed(2)+'" height="1.3" fill="#000" stroke="#000" stroke-width=".2"/><rect x="'+(3+bw/2).toFixed(2)+'" y="1.2" width="'+(bw/2).toFixed(2)+'" height="1.3" fill="#fff" stroke="#000" stroke-width=".2"/><g font-family="Arial" font-size="2" text-anchor="middle" stroke="#fff" stroke-width=".5" paint-order="stroke"><text x="3" y="5">0</text><text x="'+(3+bw/2).toFixed(2)+'" y="5">'+(bar.total/2).toLocaleString('id-ID')+'</text><text x="'+(3+bw).toFixed(2)+'" y="5">'+bar.total.toLocaleString('id-ID')+' m</text></g></svg>';
    var sw=function(kind){var w=(11*k).toFixed(2),h=(4.2*k).toFixed(2);
      if(kind==='ok')return '<svg width="'+w+'mm" height="'+h+'mm" viewBox="0 0 22 8.4"><rect x="1" y="1" width="20" height="6.4" fill="none" stroke="#ff1a1a" stroke-width="1.6"/></svg>';
      if(kind==='no')return '<svg width="'+w+'mm" height="'+h+'mm" viewBox="0 0 22 8.4"><defs><pattern id="lh" patternUnits="userSpaceOnUse" width="2.6" height="2.6" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="2.6" stroke="#1e6bff" stroke-width=".9"/></pattern></defs><rect x="1" y="1" width="20" height="6.4" fill="url(#lh)" stroke="#ff1a1a" stroke-width="1.6"/></svg>';
      var col=kind==='jalan'?'#ff1a1a':'#18d6e0';return '<svg width="'+w+'mm" height="'+h+'mm" viewBox="0 0 22 8.4"><line x1="1" y1="4.2" x2="19" y2="4.2" stroke="'+col+'" stroke-width="1.2"/><path d="M17 2.4 L21 4.2 L17 6 Z" fill="'+col+'"/></svg>';};
    var li=function(arr,cls){return '<ol'+(cls?' class="'+cls+'"':'')+'>'+arr.map(function(x){return '<li>'+rich(x)+'</li>';}).join('')+'</ol>';};
    var t=R.title;
    if(R.style==='rapi')return rapiHtml(R,{u:u,barSvg:barSvg,sw:sw,li:li});
    return '<section class="sheet"><div class="top">'+
      '<div class="hd"><div class="nm">Nama Pemohon :<b>'+esc(R.head.pemohon||'')+'</b></div><div class="ls"><span>Luas &nbsp;:</span><span>'+esc(R.head.luas)+' m2</span></div></div>'+
      '<div class="tt"><div class="t1">PETA ANALISA PENATAGUNAAN TANAH</div><div class="t1">TEMA : '+esc(t.tema)+'</div><div class="t2">Lokasi Tanah : '+esc(t.lokasi)+'</div><div class="t2">Tahun '+esc(t.tahun)+'</div>'+
        '<table class="nt"><tr><td>Nomor</td><td>'+(t.nomor?': '+esc(t.nomor):'')+'</td></tr><tr><td>Tanggal</td><td>'+(t.tanggal?': '+esc(t.tanggal):'')+'</td></tr></table></div>'+
      '<div class="mapbox"><div class="map"></div><div class="carto"><div class="rose"><img src="'+u('assets/app/compass-rose.png')+'" alt=""><span style="left:50%;top:0;transform:translateX(-50%)">U</span><span style="left:50%;bottom:0;transform:translateX(-50%)">S</span><span style="left:0;top:50%;transform:translateY(-50%)">B</span><span style="right:0;top:50%;transform:translateY(-50%)">T</span></div><div class="sk">Skala : 1:'+R.scale.toLocaleString('id-ID')+'</div>'+barSvg+'</div></div>'+
      '<div class="mid"><div class="lc">'+
        '<div class="ket"><span class="h">KET :</span><div>'+sw('ok')+'Tersedia</div><div>'+sw('jalan')+'Jalan</div><div>'+sw('no')+'Tidak Tersedia</div><div>'+sw('sungai')+'Sungai</div></div>'+
        '<div class="info"><table>'+R.info.map(function(r){return '<tr><td class="k">'+esc(r[0])+'</td><td class="c">:</td><td>'+esc(r[1])+'</td></tr>';}).join('')+'</table></div>'+
        '<div class="cat">'+(R.catatan?'Catatan : '+esc(R.catatan):'')+'</div>'+
        '<div class="ins-h">PETA LOKASI BIDANG DIMOHONKAN</div>'+
        '<div class="inset"><div class="inset-map"></div><div class="callout">LOKASI BIDANG</div></div>'+
      '</div><div class="rc">'+
        '<div class="sec">I. PERTIMBANGAN ASPEK PENATAAN DAN PEMBERDAYAAN</div>'+
        '<p>Berdasarkan hasil validasi terhadap :</p>'+li(R.dasar,'al')+
        '<p>Permohonan Saudara. dapat disampaikan sebagai berikut:</p>'+li(R.pert,'al')+
        '<div class="sec">II. KESIMPULAN</div>'+li(R.kes,'')+
      '</div></div></div>'+
      '<div class="foot"><div class="fl"><table><tr><td class="k">Tanggal</td><td class="c">:</td><td>'+esc(R.foot.tgl)+'</td></tr><tr><td class="k">Dianalisis Oleh</td><td class="c">:</td><td>'+esc(R.foot.analis)+'</td></tr><tr><td class="k">Diperiksa Oleh</td><td class="c">:</td><td>'+esc(R.foot.pemeriksa)+'</td></tr></table></div>'+
        '<div class="fr"><div>'+esc(R.sign.an)+'<br>'+esc(R.sign.jabatan)+'<br>'+esc(R.sign.kantor)+'</div><div>'+esc(R.sign.nama||'………………………………')+'<br>NIP. '+esc(R.sign.nip||'………………………')+'</div></div></div>'+
    '</section>';
  }
  function rapiHtml(R,h){
    var t=R.title,u=h.u,sw=h.sw,li=h.li;
    return '<section class="sheet"><div class="top">'+
      '<div class="hd"><div class="nm">Nama Pemohon :<b>'+esc(R.head.pemohon||'')+'</b></div><div class="ls"><span>Luas :</span><b>'+esc(R.head.luas)+' m2</b></div></div>'+
      '<div class="tt"><div class="tc"><div class="t1">PETA ANALISA PENATAGUNAAN TANAH</div><div class="t1">TEMA : '+esc(t.tema)+'</div><div class="t2">Lokasi Tanah : '+esc(t.lokasi)+'</div><div class="t2">Tahun '+esc(t.tahun)+'</div></div>'+
        '<div class="nt2"><div><span>Nomor</span>: '+esc(t.nomor||'')+'</div><div><span>Tanggal</span>: '+esc(t.tanggal||'')+'</div></div></div>'+
      '<div class="mapbox"><div class="map"></div><div class="carto"><div class="rose"><img src="'+u('assets/app/compass-rose.png')+'" alt=""><span style="left:50%;top:0;transform:translateX(-50%)">U</span><span style="left:50%;bottom:0;transform:translateX(-50%)">S</span><span style="left:0;top:50%;transform:translateY(-50%)">B</span><span style="right:0;top:50%;transform:translateY(-50%)">T</span></div><div class="sk">Skala : 1:'+R.scale.toLocaleString('id-ID')+'</div>'+h.barSvg+'</div></div>'+
      '<div class="mid"><div class="lc">'+
        '<div class="ket"><div class="hbar">KETERANGAN</div><div class="g"><div>'+sw('ok')+'Tersedia</div><div>'+sw('jalan')+'Jalan</div><div>'+sw('no')+'Tidak Tersedia</div><div>'+sw('sungai')+'Sungai</div></div></div>'+
        '<div class="info"><table>'+R.info.map(function(r){return '<tr><td class="k">'+esc(r[0])+'</td><td class="c">:</td><td>'+esc(r[1])+'</td></tr>';}).join('')+'</table></div>'+
        (R.catatan?'<div class="cat">Catatan : '+esc(R.catatan)+'</div>':'')+
        '<div class="ins-h">PETA LOKASI BIDANG DIMOHONKAN</div>'+
        '<div class="inset"><div class="inset-map"></div><div class="callout">LOKASI BIDANG</div></div>'+
      '</div><div class="rc">'+
        '<div class="hbar">I. PERTIMBANGAN ASPEK PENATAAN DAN PEMBERDAYAAN</div><div class="body">'+
        '<p>Berdasarkan hasil validasi terhadap :</p>'+li(R.dasar,'al')+
        '<p>Permohonan Saudara dapat disampaikan sebagai berikut:</p>'+li(R.pert,'al')+'</div>'+
        '<div class="hbar">II. KESIMPULAN</div><div class="body">'+li(R.kes,'')+'</div>'+
      '</div></div></div>'+
      '<div class="foot"><div class="fl"><table><tr><td class="k">Tanggal</td><td class="c">:</td><td>'+esc(R.foot.tgl)+'</td></tr><tr><td class="k">Dianalisis Oleh</td><td class="c">:</td><td>'+esc(R.foot.analis)+'</td></tr><tr><td class="k">Diperiksa Oleh</td><td class="c">:</td><td>'+esc(R.foot.pemeriksa)+'</td></tr></table></div>'+
        '<div class="fr"><div>'+esc(R.sign.an)+'<br>'+esc(R.sign.jabatan)+'<br>'+esc(R.sign.kantor)+'</div><div class="sgn"><span class="nm2">'+esc(R.sign.nama||'………………………………')+'</span><br>NIP. '+esc(R.sign.nip||'………………………')+'</div></div></div>'+
    '</section>';
  }
  function printNow(){
    if(!st.kav.length){toast('Pilih bidang terlebih dahulu.',3500);return;}
    if(st.step==='cut'){toast('Tekan Selesai pada langkah pecah bidang terlebih dahulu.',3500);return;}
    var win=window.open('','_blank');
    if(!win){toast('Izinkan pop-up untuk membuka Peta Analisis.',5000);return;}
    try{win.document.write('<!doctype html><title>Menyiapkan peta analisis…</title><p style="font:15px Arial,sans-serif;padding:32px;color:#0b3b35">Menyiapkan Peta Analisis Penatagunaan Tanah…</p>');win.document.close();}catch(_e){}
    var p=prefs(),ids={tema:'paTema',desaWord:'paDesaWord',guna:'paGuna',catatan:'paCatatan',analis:'paAnalis',pemeriksa:'paPemeriksa',an:'paAn',jabatan:'paJabatan',kantor:'paKantor',pejabat:'paPejabat',nip:'paNip',paper:'paPaper',base:'paBase',layoutMode:'paLayoutMode'};
    Object.keys(ids).forEach(function(k){p[k]=$(ids[k]).value;});
    p.factors={};FACTORS.forEach(function(f){p.factors[f.id]=factorOn(f.id);});
    if(st.edited.dasar){var first=$('paDasar').value.split('\n').map(function(x){return x.trim().replace(/^([a-z]|\d+)[\.\)]\s+/i,'');}).filter(Boolean)[0]||'',src=polaSrc();
      p.legal=p.legal||{};if(first&&/peraturan|perda|perbup|keputusan/i.test(first)&&first!==src.legal)p.legal[src.id]=first;else delete p.legal[src.id];}
    savePrefs(p);
    if(!$('paPemohon').value.trim())toast('Nama pemohon belum diisi.',4000);
    // Tunggu jalan/sungai OSM sebentar (bila diminta) supaya ikut tercetak.
    var wait=$('paOsm').checked&&!st.osm?Promise.race([fetchOsm(),new Promise(function(r){setTimeout(r,6000);})]):Promise.resolve();
    // Nomor register dari Google Sheet (js/akses-cetak.js); null bila fitur akses belum aktif.
    var sc=subjectCenter(),regP=window.sobatAkses?window.sobatAkses.daftar('analisis',{desa:$('paDesa').value.trim(),kecamatan:$('paKec').value.trim(),koordinat:sc.lat.toFixed(6)+', '+sc.lng.toFixed(6),luas:Math.round(totalArea()*100)/100,
      ket:[$('paPemohon').value.trim()?'Pemohon '+$('paPemohon').value.trim().toUpperCase():'',$('paNomor').value.trim()?'Nomor '+$('paNomor').value.trim():'',$('paTema').value.trim()].filter(Boolean).join('; ')}):Promise.resolve(null);
    Promise.all([wait,regP]).then(function(rr){
      var st2={css:'',mini:'',tanda:''}; // Format mengikuti juknis: tanpa QR/label register; cetakan tetap dicatat di sheet Rekap.
      var R=collectPayload(),u=function(x){return new URL(x,location.href).href;},paper=PAPERS[R.paper]||PAPERS.A4;
      var doc='<!doctype html><html lang="id"><head><meta charset="utf-8"><title>'+esc(R.filename)+'</title><link rel="stylesheet" href="'+u('css/leaflet.css')+'"><style>'+sheetCss(R)+st2.css+'.foot .fl{position:relative}.foot .fl .sa-mini{right:3mm;bottom:3mm}</style></head><body>'+st2.tanda+
        '<div class="screen-bar"><span>Pratinjau Peta Analisis. Pada dialog cetak pilih kertas <b>'+esc(paper.label)+'</b>, orientasi <b>Potret</b>, margin <b>Tidak ada</b>, dan skala <b>100%</b> agar skala peta tepat, lalu <b>Simpan sebagai PDF</b>.</span><button type="button">Cetak / Simpan PDF</button></div>'+
        sheetHtml(R).replace('<div class="foot"><div class="fl">','<div class="foot"><div class="fl">'+st2.mini)+'<script src="'+u('js/leaflet.js')+'"><\/script><script>('+sheetMain.toString()+')('+JSON.stringify(R).replace(/</g,'\\u003c')+');<\/script></body></html>';
      try{win.location.replace(URL.createObjectURL(new Blob([doc],{type:'text/html;charset=utf-8'})));}
      catch(_blob){win.document.open();win.document.write(doc);win.document.close();}
      toast('Peta Analisis dibuka di tab baru ('+R.paper+').',5000);
    });
  }
  $('paPrint').addEventListener('click',printNow);

  window.sobatOpenPetaAnalisis=open;
  // Tombol "Cetak Peta Analisis" di panel analisis bidang (bidang terpilih dari poligon sedesa atau bidang lain).
  document.addEventListener('click',function(ev){
    var b=ev.target.closest&&ev.target.closest('[data-st-peta-analisis]');if(!b)return;
    ev.preventDefault();
    var la=ux().lastAnalysis&&ux().lastAnalysis();
    if(!la||!la.model||la.model.mode!=='polygon'){toast('Pilih satu bidang terlebih dahulu.',3500);return;}
    if(ux().isPhone&&ux().isPhone()&&ux().hideResult)ux().hideResult(true);
    open(la.model.geojson);
  });
})();
