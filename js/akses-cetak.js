/*
 * SOBAT TARU — profil akses cetak lewat Google Sheet.
 *
 * Semua jenis cetak wajib masuk dengan Google (hanya nama dan email). Profil akun dibaca dari
 * sheet "Akses" melalui Google Apps Script (apps-script/akses-cetak.gs):
 *   Umum (bawaan, tidak terdaftar)  → Cetak Ringkas
 *   Pegawai Kantah                  → + Cetak hasil analisis lengkap dan Cetak 1 Halaman
 *   Peta Analisis / Telaah Spasial  → + Peta Analisis / Peta Telaah Spasial
 *   Semua                           → semua jenis cetak
 * Login yang sama dipakai untuk mengambil SHP dari Google Drive kantor (js/drive-shp.js). Apps Script
 * memberi tahu apakah email itu termasuk orang yang dibagikan folder SHP (drive: true/false).
 * Setiap cetakan dicatat di sheet "Rekap" dan mendapat nomor register serta QR verifikasi
 * (verifikasi.html). Cetakan yang gagal dicatat diberi tanda "DRAF – TIDAK TERDAFTAR".
 *
 * Bila SCRIPT_URL masih kosong, aplikasi berjalan seperti sebelumnya: cetak bebas, dan
 * Peta Analisis / Peta Telaah memakai password (js/kunci-fitur.js).
 *
 * Catatan: pemeriksaan di peramban adalah pintu utama, bukan pengaman mutlak. Keabsahan cetakan
 * dijamin oleh nomor register dan kode verifikasi yang dibuat di server Google (Apps Script).
 */
(function(){
  'use strict';

  var CONFIG={
    SCRIPT_URL:'https://script.google.com/macros/s/AKfycbzuFGzO19l7My8zOXW-dJ7Y-3t60qflZhUpJjP_Ep-YxsG-s5dkgDoZI7Z28jNUPcoy/exec',
    CLIENT_ID:'215764276450-da9eusoo0cj74jkitj5md7nrlvpideqa.apps.googleusercontent.com',
    // Login biasa hanya nama & email. Izin drive.file (hanya berkas yang dipilih lewat Google Picker)
    // diminta untuk akun yang sama saat tombol Google Drive ditekan, karena selama aplikasi OAuth masih
    // berstatus Testing, Google menolak akun non-test user yang dimintai izin Drive.
    SCOPE:'openid email profile',
    DRIVE_SCOPE:'https://www.googleapis.com/auth/drive.file'
  };
  var GIS_URL='https://accounts.google.com/gsi/client';
  var KEY='sobatAksesCetak',SEGAR_MS=10*60*1000;
  var IZIN={ringkas:'ringkas',lengkap:'lengkap',eksplor:'lengkap',analisis:'analisis',telaah:'telaah'};
  var NAMA={ringkas:'Cetak Ringkas',lengkap:'Cetak Hasil Analisis',eksplor:'Cetak 1 Halaman',analisis:'Peta Analisis',telaah:'Peta Telaah Spasial'};

  var kunciAsli=window.sobatKunci||null;
  function aktif(){return !!CONFIG.SCRIPT_URL;}
  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function toast(t,d){if(window.sobatUx&&window.sobatUx.showToast)window.sobatUx.showToast(t,d);else if(window.brToast)window.brToast(t,d);}

  /* ---------- Sesi (sessionStorage, hilang saat tab ditutup) ---------- */
  var mem=null;
  function sesi(){
    if(mem)return mem;
    try{mem=JSON.parse(sessionStorage.getItem(KEY)||'null');}catch(_e){mem=null;}
    return mem;
  }
  function simpan(s){mem=s;try{if(s)sessionStorage.setItem(KEY,JSON.stringify(s));else sessionStorage.removeItem(KEY);}catch(_e){}perbaruiUi();}
  function tokenBerlaku(s){return !!(s&&s.token&&Date.now()<s.exp-60000);}
  function profilSegar(s){return tokenBerlaku(s)&&s.profil&&Date.now()-(s.t||0)<SEGAR_MS;}
  function punya(s,izin){return !!(s&&s.izin&&s.izin.indexOf(izin)>=0);}
  function adaScopeDrive(s){return !!(s&&s.scope&&String(s.scope).split(/\s+/).indexOf(CONFIG.DRIVE_SCOPE)>=0);}

  /* ---------- Google Identity Services ---------- */
  var gisPromise=null;
  function muatGis(){
    if(window.google&&google.accounts&&google.accounts.oauth2)return Promise.resolve();
    if(gisPromise)return gisPromise;
    gisPromise=new Promise(function(res,rej){
      var s=document.createElement('script');s.src=GIS_URL;s.async=true;
      s.onload=function(){(window.google&&google.accounts&&google.accounts.oauth2)?res():rej(new Error('gis'));};
      s.onerror=function(){gisPromise=null;rej(new Error('gis'));};
      document.head.appendChild(s);
    });
    return gisPromise;
  }
  // Harus dipanggil langsung dari klik agar jendela masuk Google tidak diblokir.
  function mintaToken(pilihAkun,ekstra){
    return new Promise(function(res,rej){
      var client=google.accounts.oauth2.initTokenClient(Object.assign({
        client_id:CONFIG.CLIENT_ID,scope:CONFIG.SCOPE,
        callback:function(r){if(!r||r.error){rej(new Error(r&&r.error==='access_denied'?'denied':'gagal'));return;}res(r);},
        error_callback:function(e){rej(new Error(e&&e.type==='popup_closed'?'closed':e&&e.type==='popup_failed_to_open'?'blocked':'gagal'));}
      },ekstra||{}));
      client.requestAccessToken({prompt:pilihAkun?'select_account':''});
    });
  }
  function pesanMasuk(err){
    var m=err&&err.message;
    if(m==='closed')return 'Jendela masuk Google ditutup sebelum selesai.';
    if(m==='blocked')return 'Jendela masuk Google diblokir peramban. Izinkan pop-up untuk situs ini.';
    if(m==='denied')return 'Izin masuk ditolak.';
    if(m==='gis')return 'Layanan masuk Google tidak dapat dimuat. Periksa koneksi internet.';
    return (err&&err.pesan)||'Gagal masuk dengan Google. Coba lagi.';
  }

  /* ---------- Apps Script ---------- */
  function panggil(body){
    var ctl=window.AbortController?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort();},20000);
    // text/plain agar tidak memicu preflight CORS (Apps Script tidak melayani OPTIONS).
    return fetch(CONFIG.SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),redirect:'follow',signal:ctl?ctl.signal:undefined})
      .then(function(r){if(!r.ok)throw new Error('http');return r.json();})
      .finally(function(){clearTimeout(timer);});
  }
  function muatProfil(masuk){
    var s=sesi();
    return panggil({aksi:'profil',token:s.token,nama:s.nama||'',masuk:!!masuk}).then(function(j){
      if(!j||!j.ok){var e=new Error('profil');e.pesan=(j&&j.pesan)||'Profil akses tidak dapat dibaca.';throw e;}
      var n=sesi()||{};n.email=j.email;n.nama=j.nama||n.nama||j.email;n.profil=j.profil;n.izin=j.izin||[];n.alasan=j.alasan||'';
      // drive: true = email ini dibagikan folder SHP kantor, false = tidak, null = belum diketahui (Apps Script lama).
      n.drive=typeof j.drive==='boolean'?j.drive:null;n.t=Date.now();simpan(n);return n;
    });
  }
  function masukLalu(pilihAkun){
    return muatGis().then(function(){return mintaToken(pilihAkun);}).then(function(r){
      var s={token:r.access_token,exp:Date.now()+(Number(r.expires_in)||3600)*1000,scope:r.scope||''};simpan(s);
      return fetch('https://www.googleapis.com/oauth2/v3/userinfo',{headers:{Authorization:'Bearer '+s.token}}).then(function(x){return x.ok?x.json():{};}).catch(function(){return {};})
        .then(function(u){var n=sesi();n.nama=u.name||'';n.email=u.email||'';simpan(n);return muatProfil(true);});
    });
  }
  var latar=null;
  function segarkanLatar(){
    if(latar||!aktif())return;
    var s=sesi();if(!tokenBerlaku(s)||profilSegar(s))return;
    latar=muatProfil().catch(function(){}).then(function(){latar=null;});
  }
  function keluar(){
    var s=sesi();simpan(null);
    if(s&&s.token&&window.google&&google.accounts&&google.accounts.oauth2)try{google.accounts.oauth2.revoke(s.token,function(){});}catch(_e){}
    // Modul Drive menghapus salinan ZIP di perangkat saat pengguna keluar.
    try{document.dispatchEvent(new CustomEvent('sobat:keluar'));}catch(_e){}
  }
  // Izin Drive untuk akun yang sudah masuk (mis. sesi lama sebelum login disatukan, atau izin Drive
  // tidak dicentang di layar persetujuan Google). Akun yang sama diminta lewat login_hint.
  function mintaIzinDrive(){
    var s=sesi();
    return muatGis().then(function(){
      return mintaToken(false,{scope:CONFIG.DRIVE_SCOPE,include_granted_scopes:true,login_hint:s&&s.email||''});
    }).then(function(r){
      var lama=sesi()||{};
      var n={token:r.access_token,exp:Date.now()+(Number(r.expires_in)||3600)*1000,scope:r.scope||'',nama:lama.nama||'',email:lama.email||''};
      simpan(n);
      // Profil dibaca ulang dengan token baru, sehingga bila akun yang dipilih berbeda, profilnya ikut benar.
      return muatProfil(false);
    });
  }

  /* ---------- Dialog ---------- */
  var css=
    '.sa-shell{position:fixed;inset:0;z-index:31000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(6,30,26,.6);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}.sa-shell.open{display:flex}'+
    '.sa-box{width:min(420px,100%);padding:22px 20px 18px;border-radius:16px;background:#fff;box-shadow:0 24px 70px rgba(0,0,0,.35);color:#1d2b29;font-family:inherit;text-align:center}'+
    '.sa-ico{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;margin-bottom:10px;border-radius:50%;background:#dcefe9;color:#0b4f44;font-size:22px}.sa-ico.warn{background:#fdf0d8;color:#9a5b00}'+
    '.sa-box h2{margin:0 0 6px;color:#0b4f44;font-size:17px}.sa-box p{margin:0 0 10px;color:#5b6e69;font-size:12.8px;line-height:1.5}'+
    '.sa-list{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:#f3f8f6;text-align:left;font-size:12.5px;line-height:1.5;color:#1d2b29}.sa-list li{margin-left:16px}'+
    '.sa-note{margin:0 0 12px;padding:9px 11px;border-left:4px solid #e0a800;border-radius:6px;background:#fffaf0;text-align:left;font-size:12px;line-height:1.45;color:#5c4300}'+
    '.sa-acc{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:4px 8px;margin:0 0 12px;font-size:12px;color:#5b6e69}.sa-acc b{color:#1d2b29}.sa-tag{padding:1px 8px;border-radius:10px;background:#e6f2ee;color:#0b4a40;font-weight:700}'+
    '.sa-link{border:0;background:none;padding:0;color:#0b6b8f;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer}'+
    '.sa-msg{min-height:18px;margin:4px 0;font-size:12px;font-weight:700;color:#b42318}.sa-msg.ok{color:#0b6b4f}'+
    '.sa-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px}.sa-actions.one{grid-template-columns:1fr}'+
    '.sa-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:11px 14px;border:1px solid #c9dad5;border-radius:10px;background:#fff;color:#0b4f44;font-weight:800;font-size:14px;cursor:pointer;font-family:inherit}'+
    '.sa-btn.primary{background:#0b4f44;border-color:#0b4f44;color:#fff}.sa-btn:disabled{opacity:.55;cursor:wait}'+
    '.sa-hak{list-style:none;padding-left:12px}.sa-hak li{margin:0}.sa-hak li.ok{color:#0b6b4f;font-weight:700}.sa-hak li.no{color:#8a9a96}'+
    '.sa-g{display:inline-flex;width:18px;height:18px;border-radius:50%;background:#fff;align-items:center;justify-content:center}'+
    '@media(max-width:480px){.sa-shell{align-items:flex-end;padding:0}.sa-box{width:100%;border-radius:18px 18px 0 0;padding:22px 18px calc(18px + env(safe-area-inset-bottom))}}';
  var G_SVG='<span class="sa-g"><svg width="14" height="14" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg></span>';

  var shell=null,tunda=null,sibuk=false;
  function bangun(){
    if(shell)return;
    var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
    shell=document.createElement('div');shell.className='sa-shell';shell.id='sobatAksesModal';shell.setAttribute('aria-hidden','true');
    shell.innerHTML='<div class="sa-box" role="dialog" aria-modal="true" aria-labelledby="saTitle"></div>';
    document.body.appendChild(shell);
    shell.addEventListener('click',function(ev){
      if(ev.target===shell){tutup();return;}
      var b=ev.target.closest&&ev.target.closest('[data-sa]');if(!b||b.disabled)return;
      var a=b.getAttribute('data-sa');
      if(a==='batal')tutup();
      else if(a==='masuk')klikMasuk(false);
      else if(a==='ganti'){keluar();klikMasuk(true);}
      else if(a==='keluar'){keluar();tutup();toast('Sudah keluar dari akun cetak.',3000);}
      else if(a==='lanjut'){var t=tunda;tutup();if(t&&t.lanjut)t.lanjut(sesi());}
      else if(a==='ringkas'){var t2=tunda;tutup();var go=t2&&t2.jenis==='ringkas'&&t2.lanjut?t2.lanjut:window.sobatCetakRingkasNow;if(typeof go==='function')go(sesi());}
      else if(a==='ulang'){var t3=tunda;if(t3&&t3.jenis===null)bukaAkun();else if(t3)minta(t3.jenis,t3.lanjut,t3.opt);}
    });
    document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&shell.classList.contains('open')){ev.stopPropagation();tutup();}},true);
  }
  function buka(html){
    bangun();shell.querySelector('.sa-box').innerHTML=html;
    shell.classList.add('open');shell.setAttribute('aria-hidden','false');
    setTimeout(function(){var b=shell.querySelector('.sa-btn.primary');if(b)try{b.focus();}catch(_e){}},60);
  }
  function tutup(){if(!shell)return;shell.classList.remove('open');shell.setAttribute('aria-hidden','true');tunda=null;}
  function akunHtml(s){
    return s&&s.email?'<div class="sa-acc"><span>Masuk sebagai <b>'+esc(s.email)+'</b></span><span class="sa-tag">'+esc(s.profil||'Umum')+'</span><button type="button" class="sa-link" data-sa="ganti">Ganti akun</button><button type="button" class="sa-link" data-sa="keluar">Keluar</button></div>':'';
  }
  function layarMasuk(jenis,pesan){
    buka('<div class="sa-ico"><i class="fas fa-user-lock" aria-hidden="true"></i></div><h2 id="saTitle">Masuk untuk Mencetak</h2>'+
      '<p>'+(jenis?esc(NAMA[jenis])+' memerlukan akun Google.':'Masuk dengan akun Google untuk membuka fitur cetak sesuai profil akses Anda.')+' Setiap cetakan dicatat dan diberi nomor register. Yang dibaca dari akun Anda hanya nama dan alamat email.</p>'+
      '<p>Login yang sama dipakai untuk mengambil SHP dari Google Drive kantor bila akun Anda terdaftar; izin Google Drive baru diminta saat Anda membukanya.</p>'+
      '<div class="sa-msg" id="saMsg" role="status" aria-live="polite">'+esc(pesan||'')+'</div>'+
      '<div class="sa-actions"><button type="button" class="sa-btn" data-sa="batal">Batal</button><button type="button" class="sa-btn primary" data-sa="masuk">'+G_SVG+'Masuk dengan Google</button></div>');
    muatGis().catch(function(){});
  }
  function layarMemuat(teks){
    buka('<div class="sa-ico"><i class="fas fa-circle-notch fa-spin" aria-hidden="true"></i></div><h2 id="saTitle">'+esc(teks||'Memeriksa profil akses…')+'</h2><p>Sebentar, sedang menghubungi Google Sheet SOBAT TARU.</p><div class="sa-actions one"><button type="button" class="sa-btn" data-sa="batal">Batal</button></div>');
  }
  function layarGagal(pesan){
    buka('<div class="sa-ico warn"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i></div><h2 id="saTitle">Profil akses belum terbaca</h2><p>'+esc(pesan||'Periksa koneksi internet lalu coba lagi.')+'</p>'+akunHtml(sesi())+
      '<div class="sa-actions"><button type="button" class="sa-btn" data-sa="batal">Tutup</button><button type="button" class="sa-btn primary" data-sa="ulang">Coba lagi</button></div>');
  }
  function layarRingkas(ditolak){
    var s=sesi();
    buka('<div class="sa-ico"><i class="fas fa-file-alt" aria-hidden="true"></i></div><h2 id="saTitle">Cetak Ringkas</h2>'+
      (ditolak?'<p>Cetak hasil analisis lengkap khusus pegawai Kantor Pertanahan. Profil akun Anda: <b>'+esc(s&&s.profil||'Umum')+'</b>.</p>':'<p>Cetakan ringkas hasil analisis SOBAT TARU.</p>')+
      '<ul class="sa-list"><li>Rekap hasil analisis seperti di panel analisis</li><li>Peta lokasi bidang atau titik di atas citra Google Satelit</li><li>Nomor register dan QR untuk cek keaslian</li></ul>'+
      '<div class="sa-note">Peta Analisis dan Telaah Spasial lengkap (dengan overlay setiap layer) diperoleh melalui layanan PNBP di Kantor Pertanahan Kabupaten Sumbawa Barat.</div>'+
      akunHtml(s)+
      '<div class="sa-actions"><button type="button" class="sa-btn" data-sa="batal">Batal</button><button type="button" class="sa-btn primary" data-sa="ringkas"><i class="fas fa-print" aria-hidden="true"></i>Cetak Ringkas</button></div>');
  }
  function layarDitolak(jenis){
    var s=sesi();
    buka('<div class="sa-ico warn"><i class="fas fa-lock" aria-hidden="true"></i></div><h2 id="saTitle">'+esc(NAMA[jenis])+' Terkunci</h2>'+
      '<p>Profil akun Anda (<b>'+esc(s&&s.profil||'Umum')+'</b>) belum termasuk '+esc(NAMA[jenis])+'. Minta admin SOBAT TARU menambahkan email Anda di sheet Akses.</p>'+akunHtml(s)+
      '<div class="sa-actions one"><button type="button" class="sa-btn primary" data-sa="batal">Tutup</button></div>');
  }
  function layarBlokir(){
    var s=sesi();
    if(s&&s.alasan==='umum-ditutup'){
      buka('<div class="sa-ico warn"><i class="fas fa-lock" aria-hidden="true"></i></div><h2 id="saTitle">Layanan Cetak untuk Umum Sedang Ditutup</h2>'+
        '<p>Untuk sementara fitur cetak SOBAT TARU hanya dapat dipakai pegawai Kantor Pertanahan Kabupaten Sumbawa Barat yang terdaftar. Anda tetap dapat melihat peta dan hasil analisis di panel.</p>'+akunHtml(s)+
        '<div class="sa-actions one"><button type="button" class="sa-btn primary" data-sa="batal">Tutup</button></div>');
      return;
    }
    buka('<div class="sa-ico warn"><i class="fas fa-ban" aria-hidden="true"></i></div><h2 id="saTitle">Akses Cetak Diblokir</h2>'+
      '<p>Akun ini tidak dapat mencetak di SOBAT TARU. Anda tetap dapat melihat hasil analisis di panel. Hubungi Kantor Pertanahan Kabupaten Sumbawa Barat bila ini keliru.</p>'+akunHtml(s)+
      '<div class="sa-actions one"><button type="button" class="sa-btn primary" data-sa="batal">Tutup</button></div>');
  }
  function layarLanjut(jenis){
    var s=sesi();
    buka('<div class="sa-ico"><i class="fas fa-check" aria-hidden="true"></i></div><h2 id="saTitle">Siap Mencetak</h2><p>'+esc(NAMA[jenis])+' akan dicatat atas nama <b>'+esc(s&&(s.nama||s.email)||'')+'</b>.</p>'+akunHtml(s)+
      '<div class="sa-actions"><button type="button" class="sa-btn" data-sa="batal">Batal</button><button type="button" class="sa-btn primary" data-sa="lanjut"><i class="fas fa-print" aria-hidden="true"></i>Lanjut cetak</button></div>');
  }

  var HAK=[['ringkas','Cetak Ringkas'],['lengkap','Cetak hasil analisis lengkap & Cetak 1 Halaman'],['analisis','Peta Analisis'],['telaah','Peta Telaah Spasial'],['bermasalah','Tanda bidang bermasalah (sengketa/perkara/blokir)'],['bm_edit','Dashboard: ubah data bidang bermasalah'],['admin','Dashboard admin: pengguna, akses, infografis']];
  function layarAkun(){
    var s=sesi();
    buka('<div class="sa-ico"><i class="fas fa-user-check" aria-hidden="true"></i></div><h2 id="saTitle">'+esc(s&&(s.nama||s.email)||'Akun cetak')+'</h2>'+
      '<p>'+esc(s&&s.email||'')+' • profil <b>'+esc(s&&s.profil||'Umum')+'</b></p>'+
      '<ul class="sa-list sa-hak">'+HAK.filter(function(h){return h[0]!=='admin'||punya(s,'admin');}).map(function(h){var ok=punya(s,h[0]);return '<li class="'+(ok?'ok':'no')+'">'+(ok?'✓ ':'✕ ')+esc(h[1])+'</li>';}).join('')+
        (s&&typeof s.drive==='boolean'?'<li class="'+(s.drive?'ok':'no')+'">'+(s.drive?'✓ ':'✕ ')+'Ambil SHP dari Google Drive kantor</li>':'')+'</ul>'+
      (punya(s,'lengkap')?'':'<div class="sa-note">Cetak lengkap, Peta Analisis, dan Telaah Spasial diberikan kepada petugas Kantor Pertanahan oleh admin SOBAT TARU.</div>')+
      (punya(s,'bm_edit')?'<div class="sa-actions one" style="margin-bottom:8px"><a class="sa-btn primary" href="dashboard.html" style="text-decoration:none"><i class="fas fa-tachometer-alt" aria-hidden="true"></i>Buka Dashboard'+(punya(s,'admin')?' Admin':'')+'</a></div>':'')+
      '<div class="sa-actions"><button type="button" class="sa-btn" data-sa="keluar">Keluar</button><button type="button" class="sa-btn'+(punya(s,'bm_edit')?'':' primary')+'" data-sa="batal">Tutup</button></div>');
  }
  function bukaAkun(){
    if(!aktif())return;
    var s=sesi();
    tunda={jenis:null,lanjut:null,opt:{}};
    if(profilSegar(s)||(tokenBerlaku(s)&&s.profil)){segarkanLatar();layarAkun();return;}
    if(tokenBerlaku(s)){layarMemuat();muatProfil().then(function(){if(tunda&&tunda.jenis===null)layarAkun();}).catch(function(e){if(tunda)layarGagal(e&&e.pesan);});return;}
    simpan(null);layarMasuk(null);
  }

  function klikMasuk(pilihAkun){
    if(sibuk)return;var t=tunda;if(!t)return;
    var btn=shell.querySelector('[data-sa="masuk"]'),msg=$('saMsg');
    if(!(window.google&&google.accounts&&google.accounts.oauth2)){
      // GIS belum siap: muat dulu, pengguna menekan tombol sekali lagi (agar pop-up tidak diblokir).
      if(!shell.classList.contains('open')||!btn)layarMasuk(t.jenis);
      var m=$('saMsg');if(m){m.className='sa-msg ok';m.textContent='Menyiapkan layanan masuk Google…';}
      muatGis().then(function(){var m2=$('saMsg');if(m2){m2.className='sa-msg ok';m2.textContent='Siap. Tekan Masuk dengan Google.';}}).catch(function(e){var m3=$('saMsg');if(m3){m3.className='sa-msg';m3.textContent=pesanMasuk(e);}});
      tunda=t;return;
    }
    sibuk=true;if(btn)btn.disabled=true;if(msg){msg.className='sa-msg ok';msg.textContent='Menunggu jendela masuk Google…';}
    masukLalu(pilihAkun).then(function(){sibuk=false;tunda=t;putuskan(t.jenis,t.lanjut,t.opt,false);})
      .catch(function(e){sibuk=false;tunda=t;if(e&&e.message==='profil'){layarGagal(e.pesan);return;}
        if(!shell.querySelector('[data-sa="masuk"]'))layarMasuk(t.jenis,pesanMasuk(e));
        else{var b=shell.querySelector('[data-sa="masuk"]');b.disabled=false;var m=$('saMsg');m.className='sa-msg';m.textContent=pesanMasuk(e);}});
  }

  function putuskan(jenis,lanjut,opt,sync){
    var s=sesi();tunda={jenis:jenis,lanjut:lanjut,opt:opt};
    if(jenis===null){layarAkun();return;}
    if(s&&s.profil==='Diblokir'){layarBlokir();return;}
    if(jenis==='ringkas'){layarRingkas(false);return;}
    if(punya(s,IZIN[jenis])){
      if(opt.popup&&!sync){layarLanjut(jenis);return;}
      tutup();lanjut(s);return;
    }
    if(jenis==='lengkap'||jenis==='eksplor'){layarRingkas(true);return;}
    layarDitolak(jenis);
  }

  /* minta(jenis, lanjut, {popup}) — pintu setiap jenis cetak.
   * popup:true bila lanjut() langsung membuka tab baru (perlu klik pengguna yang segar). */
  function minta(jenis,lanjut,opt){
    opt=opt||{};
    if(!aktif()){
      if((jenis==='analisis'||jenis==='telaah')&&kunciAsli){kunciAsli.minta(NAMA[jenis]==='Peta Analisis'?'Cetak Peta Analisis':NAMA[jenis],function(){lanjut(null);});return;}
      lanjut(null);return;
    }
    var s=sesi();
    tunda={jenis:jenis,lanjut:lanjut,opt:opt};
    if(profilSegar(s)){putuskan(jenis,lanjut,opt,true);return;}
    // Profil sudah pernah dibaca dan sesi Google masih berlaku: langsung pakai, perbarui diam-diam di latar.
    // Hak cetak tetap diperiksa ulang oleh Apps Script saat nomor register dibuat.
    if(tokenBerlaku(s)&&s.profil){segarkanLatar();putuskan(jenis,lanjut,opt,true);return;}
    if(tokenBerlaku(s)){
      layarMemuat();
      muatProfil().then(function(){if(!tunda||tunda.lanjut!==lanjut)return;putuskan(jenis,lanjut,opt,false);})
        .catch(function(e){if(!tunda)return;layarGagal(e&&e.pesan);});
      return;
    }
    simpan(null);layarMasuk(jenis);
  }

  /* ---------- Nomor register ---------- */
  var qrPromise=null;
  function muatQr(){
    if(window.qrcode)return Promise.resolve(window.qrcode);
    if(qrPromise)return qrPromise;
    qrPromise=new Promise(function(res){var s=document.createElement('script');s.src='js/qrcode.js?v=1';s.onload=function(){res(window.qrcode||null);};s.onerror=function(){qrPromise=null;res(null);};document.head.appendChild(s);});
    return qrPromise;
  }
  // data: {desa, kecamatan, koordinat, luas (m²), ket}. Hasil: null (fitur belum aktif), {noreg,...} atau {gagal:true,pesan}.
  function daftar(jenis,data){
    if(!aktif())return Promise.resolve(null);
    var s=sesi();
    if(!tokenBerlaku(s))return Promise.resolve({gagal:true,pesan:'Sesi Google berakhir'});
    return Promise.all([panggil({aksi:'catat',token:s.token,nama:s.nama||'',jenis:jenis,data:data||{}}),muatQr()]).then(function(r){
      var j=r[0];
      if(!j||!j.ok)return {gagal:true,ditolak:!!(j&&j.ditolak),pesan:(j&&j.pesan)||'Tidak tercatat'};
      j.url=new URL('verifikasi.html?no='+encodeURIComponent(j.noreg)+'&k='+encodeURIComponent(j.kode),location.href).href;
      return j;
    }).catch(function(){return {gagal:true,pesan:'Koneksi ke Google Sheet gagal'};});
  }
  function qrSvg(text){try{var q=window.qrcode(0,'M');q.addData(text);q.make();return q.createSvgTag({cellSize:2,margin:0,scalable:true});}catch(_e){return '';}}
  function tanggal(iso){try{return new Date(iso).toLocaleString('id-ID',{day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});}catch(_e){return '';}}

  /* stempel(reg) → potongan HTML/CSS untuk dokumen cetak.
   *   css   : gaya (sisipkan di <style>)
   *   blok  : kotak QR + nomor register (untuk laporan)
   *   mini  : label kecil di pojok bawah halaman (untuk peta berformat resmi)
   *   meta  : teks pendek nomor register
   *   tanda : tanda air "DRAF – TIDAK TERDAFTAR" bila gagal dicatat */
  function stempel(reg){
    var out={css:'',blok:'',mini:'',meta:'',tanda:''};
    if(!reg)return out;
    out.css='.sa-reg{display:flex;gap:9px;align-items:center;margin-top:3mm;padding:6px 9px;border:1px solid #cdd9d5;border-radius:6px;background:#fff;break-inside:avoid;page-break-inside:avoid}.sa-reg .qr{flex:0 0 22mm;width:22mm;height:22mm}.sa-reg .qr svg{display:block;width:100%;height:100%}.sa-reg div.t{font-size:8px;line-height:1.5;color:#3d5a53}.sa-reg div.t b{display:block;font-size:10.5px;color:#0b4a40}.sa-reg div.t code{font:700 9px/1.4 Consolas,monospace;color:#1d2b29;letter-spacing:.06em}'+
      '.sa-mini{position:absolute;z-index:50;display:flex;gap:2mm;align-items:center;padding:1mm 1.4mm;background:#fff;border:.2mm solid #555;font:6.3pt/1.3 Arial,sans-serif;color:#222}.sa-mini .qr{width:13mm;height:13mm}.sa-mini .qr svg{display:block;width:100%;height:100%}.sa-mini b{display:block;font-size:6.8pt}'+
      '.sa-wm{position:fixed;left:0;top:0;width:100%;height:100%;z-index:9999;display:flex;align-items:center;justify-content:center;pointer-events:none}.sa-wm span{transform:rotate(-32deg);color:rgba(200,30,30,.22);font:900 64px/1.1 Arial,sans-serif;letter-spacing:.06em;text-align:center;white-space:nowrap}'+
      '.sa-draf{margin-top:3mm;padding:6px 9px;border-left:4px solid #c81e1e;border-radius:4px;background:#fdecec;color:#7a1010;font-size:8.5px;line-height:1.45;break-inside:avoid}'+
      '@media print{.sa-wm{position:fixed}}';
    if(reg.gagal){
      out.meta='DRAF – tidak terdaftar';
      out.tanda='<div class="sa-wm" aria-hidden="true"><span>DRAF – TIDAK TERDAFTAR</span></div>';
      out.blok='<div class="sa-draf"><b>DRAF – tidak terdaftar.</b> Cetakan ini tidak tercatat di register SOBAT TARU ('+esc(reg.pesan||'gagal dicatat')+') sehingga bukan cetakan sah. Cetak ulang saat koneksi internet tersedia.</div>';
      out.mini='';
      return out;
    }
    var svg=qrSvg(reg.url),who=esc(reg.nama||reg.email||'')+(reg.profil?' ('+esc(reg.profil)+')':'');
    out.meta='No. Reg. '+reg.noreg;
    out.blok='<div class="sa-reg">'+(svg?'<div class="qr">'+svg+'</div>':'')+'<div class="t"><b>No. Register '+esc(reg.noreg)+'</b>Kode verifikasi <code>'+esc(reg.kode)+'</code><br>Dicetak oleh '+who+' • '+esc(tanggal(reg.waktu))+'<br>Pindai QR atau buka '+esc(reg.url.replace(/\?.*$/,''))+' untuk memeriksa keaslian cetakan ini.</div></div>';
    out.mini='<div class="sa-mini">'+(svg?'<div class="qr">'+svg+'</div>':'')+'<div><b>No. Reg. '+esc(reg.noreg)+'</b>Kode '+esc(reg.kode)+'<br>Pindai untuk cek keaslian</div></div>';
    return out;
  }

  function akunTeks(){var s=sesi();return aktif()&&s&&s.email?s.email+' • '+(s.profil||'Umum'):'';}

  /* ---------- Tampilan: tombol akun di header & tombol cetak hanya setelah masuk ---------- */
  var uiCss=
    'body.sa-anon [data-st-print],body.sa-anon [data-cetak-eksplor],body.sa-anon [data-st-peta-analisis],body.sa-anon [data-peta-telaah],'+
    'body.sa-no-ringkas [data-st-print],body.sa-no-lengkap [data-cetak-eksplor],body.sa-no-analisis [data-st-peta-analisis],body.sa-no-telaah [data-peta-telaah]{display:none!important}'+
    'body:not(.sa-anon) [data-sa-masuk-cetak]{display:none!important}'+
    '.sa-akun-btn{display:inline-flex;align-items:center;gap:7px;max-width:230px;height:36px;padding:0 14px;border:0;border-radius:10px;background:#fff;color:#0b4f44;font:700 13.5px/1 inherit;cursor:pointer;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.25)}'+
    '.sa-akun-btn:hover{background:#eef8f4}.sa-akun-btn .sa-av{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;background:#0b4f44;color:#fff;font-size:11px;font-weight:800;flex:0 0 auto}'+
    '.sa-akun-btn .sa-nm{overflow:hidden;text-overflow:ellipsis}.sa-akun-btn .sa-pf{padding:2px 7px;border-radius:8px;background:#e6f2ee;color:#0b4a40;font-size:11px}'+
    '.sobat-header .st-nav .sa-akun-btn{order:11;margin-left:8px}.sa-akun-hp{display:none}'+
    '@media (max-width:1180px){.st-nav .sa-akun-btn .sa-pf{display:none}.st-nav .sa-akun-btn{max-width:150px}}'+
    '@media (max-width:760px){.sa-akun-hp{display:inline-flex;position:absolute;right:12px;top:calc(env(safe-area-inset-top,0px) + 8px);height:36px;max-width:46vw;z-index:5}.sa-akun-hp .sa-pf{display:none}}';
  var tombolAkun=[],jejakAkses='';
  function avatar(s){var t=String(s&&(s.nama||s.email)||'?').trim();return esc(t.charAt(0).toUpperCase()||'?');}
  function perbaruiUi(){
    var b=document.body;if(!b)return;
    var on=aktif(),s=sesi(),masuk=on&&tokenBerlaku(s)&&!!(s&&s.profil);
    b.classList.toggle('sa-anon',on&&!masuk);
    ['ringkas','lengkap','analisis','telaah'].forEach(function(k){b.classList.toggle('sa-no-'+k,on&&masuk&&!punya(s,k));});
    tombolAkun.forEach(function(btn){
      btn.hidden=!on;
      btn.innerHTML=masuk?'<span class="sa-av">'+avatar(s)+'</span><span class="sa-nm">'+esc(String(s.nama||s.email).split(' ')[0])+'</span><span class="sa-pf">'+esc(s.profil)+'</span>':G_SVG+'<span class="sa-nm">Masuk</span>';
      btn.title=masuk?'Akun cetak: '+s.email+' ('+s.profil+')':'Masuk dengan Google untuk mencetak';
    });
    // Modul lain (mis. js/bidang-bermasalah.js) diberi tahu saat akun masuk/keluar atau profil berubah.
    var jejak=on?(masuk?s.email+'|'+s.profil+'|'+(s.izin||[]).join(',')+'|'+s.drive+'|'+adaScopeDrive(s):'anon'):'off';
    if(jejak!==jejakAkses){jejakAkses=jejak;setTimeout(function(){try{document.dispatchEvent(new CustomEvent('sobat:akses',{detail:{masuk:masuk,profil:masuk?s.profil:'',email:masuk?s.email:'',drive:masuk?s.drive:null}}));}catch(_e){}},0);}
  }
  function pasangUi(){
    var st=document.createElement('style');st.textContent=uiCss;document.head.appendChild(st);
    var nav=document.querySelector('.sobat-header .st-nav'),head=document.querySelector('.sobat-header');
    function buat(cls){var btn=document.createElement('button');btn.type='button';btn.className='sa-akun-btn '+cls;btn.addEventListener('click',bukaAkun);tombolAkun.push(btn);return btn;}
    if(nav)nav.appendChild(buat('sa-akun-desk'));
    if(head){if(getComputedStyle(head).position==='static')head.style.position='relative';head.appendChild(buat('sa-akun-hp'));}
    // Di panel hasil, tombol Cetak PDF diganti ajakan masuk selama belum login.
    var body=document.getElementById('stResultBody');
    function ajak(root){
      if(!root||!root.querySelectorAll)return;
      root.querySelectorAll('[data-st-print]').forEach(function(p){
        if(p.nextElementSibling&&p.nextElementSibling.hasAttribute('data-sa-masuk-cetak'))return;
        var a=document.createElement('button');a.type='button';a.className=p.className;a.setAttribute('data-sa-masuk-cetak','');
        a.innerHTML='<i class="fas fa-lock" aria-hidden="true"></i>Cetak PDF';a.title='Masuk dengan Google untuk mencetak';
        a.addEventListener('click',function(){minta('lengkap',function(){if(window.sobatOpenPrintSetup)window.sobatOpenPrintSetup();});});
        p.parentNode.insertBefore(a,p.nextSibling);
      });
    }
    if(body){ajak(body);new MutationObserver(function(){ajak(body);}).observe(body,{childList:true,subtree:true});}
    perbaruiUi();segarkanLatar();
    if(head)catatKunjungan();
    // Token Google berlaku ±1 jam: perbarui tampilan saat berakhir.
    setInterval(perbaruiUi,60000);
  }
  // Penghitung kunjungan anonim (sekali per sesi peramban, tanpa data pribadi) untuk infografis dashboard admin.
  function catatKunjungan(){
    if(!aktif()||/^(localhost|127\.)/.test(location.hostname))return;
    try{if(sessionStorage.getItem('sobatKunjungan'))return;sessionStorage.setItem('sobatKunjungan','1');}catch(_e){return;}
    var hp=window.matchMedia&&matchMedia('(max-width:760px)').matches;
    setTimeout(function(){
      try{fetch(CONFIG.SCRIPT_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({aksi:'kunjungan',perangkat:hp?'hp':'desktop'}),keepalive:true}).catch(function(){});}catch(_e){}
    },4000);
  }
  if(document.body&&!/verifikasi\.html/.test(location.pathname))pasangUi();
  else if(!/verifikasi\.html/.test(location.pathname))document.addEventListener('DOMContentLoaded',pasangUi);

  // izin(k): akun sudah masuk, sesi Google berlaku, dan profilnya memuat izin k.
  function izin(k){var s=sesi();return aktif()&&tokenBerlaku(s)&&!!(s&&s.profil)&&punya(s,k);}
  function sudahMasuk(){var s=sesi();return aktif()&&tokenBerlaku(s)&&!!(s&&s.profil);}
  // kirim(body): panggilan Apps Script atas nama akun yang sedang masuk (token ditambahkan otomatis).
  function kirim(body){
    var s=sesi();if(!aktif()||!tokenBerlaku(s))return Promise.reject(new Error('belum-masuk'));
    return panggil(Object.assign({},body,{token:s.token,nama:s.nama||''}));
  }
  /* ---------- Dipakai js/drive-shp.js: satu login untuk cetak dan SHP Drive ---------- */
  // akunDrive() → null bila belum masuk, selain itu {email, nama, profil, drive, token, izinDrive}.
  //   drive     : true/false/null (akun dibagikan folder SHP kantor menurut Apps Script)
  //   izinDrive : token ini sudah membawa izin drive.file
  function akunDrive(){
    var s=sesi();if(!aktif()||!tokenBerlaku(s)||!s.profil)return null;
    return {email:s.email,nama:s.nama,profil:s.profil,drive:typeof s.drive==='boolean'?s.drive:null,token:s.token,exp:s.exp,izinDrive:adaScopeDrive(s)};
  }
  // masukGoogle(pilihAkun): buka jendela masuk Google langsung (tanpa dialog cetak). Harus dari klik.
  function masukGoogle(pilihAkun){
    if(!aktif())return Promise.reject(new Error('nonaktif'));
    return masukLalu(!!pilihAkun).then(function(){return akunDrive();});
  }
  // Token ditolak Google (401): sesi dianggap berakhir.
  function tokenBasi(){var s=sesi();if(s){s.exp=0;simpan(s);}}
  window.sobatAkses={aktif:aktif,bukaAkun:bukaAkun,minta:minta,daftar:daftar,stempel:stempel,keluar:keluar,akunTeks:akunTeks,izin:izin,sudahMasuk:sudahMasuk,kirim:kirim,
    akunDrive:akunDrive,masukGoogle:masukGoogle,mintaIzinDrive:function(){return mintaIzinDrive().then(function(){return akunDrive();});},tokenBasi:tokenBasi,pesanMasuk:pesanMasuk,muatGis:muatGis,_config:CONFIG};

  /* ---------- Pasang ke fitur cetak yang sudah ada ---------- */
  // Peta Analisis & Peta Telaah memanggil window.sobatKunci.minta(nama, lanjut).
  window.sobatKunci={
    terbuka:function(){return kunciAsli?kunciAsli.terbuka():true;},
    minta:function(nama,lanjut){minta(/telaah/i.test(nama)?'telaah':'analisis',function(){lanjut();});}
  };
  // Tombol "Cetak PDF" panel analisis: lengkap untuk pegawai, ringkas untuk umum.
  var bukaSetup=window.sobatOpenPrintSetup;
  if(typeof bukaSetup==='function'){
    window.sobatOpenPrintSetup=function(){
      var self=this,args=arguments;
      minta('lengkap',function(){bukaSetup.apply(self,args);});
    };
  }
})();
