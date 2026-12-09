/*
 * SOBAT TARU — kunci password untuk fitur "Cetak Peta Analisis" dan "Peta Telaah Spasial".
 * Password tidak disimpan di kode: yang disimpan hanya garam (salt) dan hash PBKDF2-SHA256.
 * Input pengguna di-hash dengan cara yang sama lalu dibandingkan.
 * Setelah berhasil, kunci tetap terbuka sampai tab/peramban ditutup (sessionStorage).
 * Catatan: aplikasi ini berjalan di peramban, jadi kunci ini penghalang wajar, bukan setara keamanan server.
 * Mengganti password: hitung hash baru (lihat README bagian "Kunci fitur") lalu ganti SALT dan HASH di bawah.
 */
(function(){
  'use strict';
  var SALT='de1c6fe4e8b8383e8f9b76400c5e3b26';
  var HASH='b514898f08f94ba857bdcc4cec08c52b4116ebf20f15401e4fd98ad7ad8f736f';
  var ITER=120000;
  var KEY='sobatKunciFitur';
  var MAX_SALAH=5,JEDA_MS=30000;

  function hexToBytes(h){var a=new Uint8Array(h.length/2);for(var i=0;i<a.length;i++)a[i]=parseInt(h.substr(i*2,2),16);return a;}
  function bytesToHex(b){var s='';b=new Uint8Array(b);for(var i=0;i<b.length;i++)s+=(b[i]<16?'0':'')+b[i].toString(16);return s;}
  function samaAman(a,b){if(a.length!==b.length)return false;var d=0;for(var i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}

  function loadCryptoJs(){
    if(window.CryptoJS&&window.CryptoJS.PBKDF2)return Promise.resolve(window.CryptoJS);
    return new Promise(function(res,rej){var s=document.createElement('script');s.src='js/crypto-js.min.js';s.onload=function(){window.CryptoJS?res(window.CryptoJS):rej(new Error('CryptoJS'));};s.onerror=rej;document.head.appendChild(s);});
  }
  function hashOf(pw){
    var subtle=window.crypto&&window.crypto.subtle;
    if(subtle&&window.TextEncoder){
      return subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveBits']).then(function(k){
        return subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:hexToBytes(SALT),iterations:ITER},k,256);
      }).then(bytesToHex);
    }
    // Cadangan bila Web Crypto tidak tersedia (mis. dibuka lewat http di jaringan lokal).
    return loadCryptoJs().then(function(C){return C.PBKDF2(C.enc.Utf8.parse(pw),C.enc.Hex.parse(SALT),{keySize:8,iterations:ITER,hasher:C.algo.SHA256}).toString(C.enc.Hex);});
  }

  function terbuka(){try{return sessionStorage.getItem(KEY)===HASH.slice(0,16);}catch(_e){return !!window.__sobatKunciTerbuka;}}
  function tandaiTerbuka(){window.__sobatKunciTerbuka=true;try{sessionStorage.setItem(KEY,HASH.slice(0,16));}catch(_e){}}

  var css=
    '.sk-shell{position:fixed;inset:0;z-index:31000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(6,30,26,.6);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}.sk-shell.open{display:flex}'+
    '.sk-box{width:min(380px,100%);padding:22px 20px 18px;border-radius:16px;background:#fff;box-shadow:0 24px 70px rgba(0,0,0,.35);color:#1d2b29;font-family:inherit;text-align:center}'+
    '.sk-ico{display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;margin-bottom:10px;border-radius:50%;background:#dcefe9;color:#0b4f44;font-size:22px}'+
    '.sk-box h2{margin:0 0 4px;color:#0b4f44;font-size:17px}.sk-box p{margin:0 0 14px;color:#5b6e69;font-size:12.5px;line-height:1.45}'+
    '.sk-field{position:relative;display:flex}.sk-field input{flex:1;min-width:0;padding:12px 44px 12px 12px;border:1px solid #c9dad5;border-radius:10px;font:600 16px/1.2 inherit;color:#1d2b29;background:#f7fbfa}'+
    '.sk-field input:focus{outline:none;border-color:#0b4f44;box-shadow:0 0 0 3px rgba(11,79,68,.15);background:#fff}'+
    '.sk-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:38px;height:38px;border:0;border-radius:8px;background:transparent;color:#5b6e69;cursor:pointer;font-size:15px}'+
    '.sk-msg{min-height:18px;margin:8px 0 2px;font-size:12px;font-weight:700;color:#b42318}.sk-msg.ok{color:#0b6b4f}'+
    '.sk-actions{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}'+
    '.sk-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:11px 14px;border:1px solid #c9dad5;border-radius:10px;background:#fff;color:#0b4f44;font-weight:800;font-size:14px;cursor:pointer;font-family:inherit}'+
    '.sk-btn.primary{background:#0b4f44;border-color:#0b4f44;color:#fff}.sk-btn:disabled{opacity:.55;cursor:wait}'+
    '.sk-shake{animation:skShake .35s}@keyframes skShake{0%,100%{transform:none}25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}'+
    '@media(max-width:480px){.sk-shell{align-items:flex-end;padding:0}.sk-box{width:100%;border-radius:18px 18px 0 0;padding:22px 18px calc(18px + env(safe-area-inset-bottom))}}';

  var shell=null,state={cb:null,salah:0,kunciSampai:0,busy:false};
  function $(id){return document.getElementById(id);}
  function build(){
    if(shell)return;
    var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
    shell=document.createElement('div');shell.className='sk-shell';shell.id='sobatKunciModal';shell.setAttribute('aria-hidden','true');
    shell.innerHTML=
      '<form class="sk-box" role="dialog" aria-modal="true" aria-labelledby="skTitle" autocomplete="off" novalidate>'+
        '<div class="sk-ico"><i class="fas fa-lock" aria-hidden="true"></i></div>'+
        '<h2 id="skTitle">Fitur Terkunci</h2>'+
        '<p id="skDesc">Masukkan password untuk membuka fitur ini.</p>'+
        '<div class="sk-field"><input id="skPass" type="password" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Password" aria-label="Password"><button class="sk-eye" id="skEye" type="button" aria-label="Tampilkan password"><i class="fas fa-eye" aria-hidden="true"></i></button></div>'+
        '<div class="sk-msg" id="skMsg" role="status" aria-live="polite"></div>'+
        '<div class="sk-actions"><button class="sk-btn" type="button" id="skCancel">Batal</button><button class="sk-btn primary" type="submit" id="skOk"><i class="fas fa-unlock" aria-hidden="true"></i>Buka</button></div>'+
      '</form>';
    document.body.appendChild(shell);
    var form=shell.querySelector('form');
    form.addEventListener('submit',function(ev){ev.preventDefault();cek();});
    $('skCancel').addEventListener('click',tutup);
    shell.addEventListener('click',function(ev){if(ev.target===shell)tutup();});
    $('skEye').addEventListener('click',function(){var i=$('skPass'),show=i.type==='password';i.type=show?'text':'password';this.innerHTML='<i class="fas fa-eye'+(show?'-slash':'')+'" aria-hidden="true"></i>';this.setAttribute('aria-label',show?'Sembunyikan password':'Tampilkan password');i.focus();});
    document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&shell.classList.contains('open')){ev.stopPropagation();tutup();}},true);
  }
  function pesan(t,ok){var m=$('skMsg');m.textContent=t||'';m.className='sk-msg'+(ok?' ok':'');}
  function tutup(){if(!shell)return;shell.classList.remove('open');shell.setAttribute('aria-hidden','true');$('skPass').value='';state.cb=null;}
  function cek(){
    if(state.busy)return;
    var now=Date.now();
    if(now<state.kunciSampai){pesan('Terlalu banyak percobaan. Coba lagi dalam '+Math.ceil((state.kunciSampai-now)/1000)+' detik.');return;}
    var pw=$('skPass').value;
    if(!pw){pesan('Isi password terlebih dahulu.');$('skPass').focus();return;}
    state.busy=true;$('skOk').disabled=true;pesan('Memeriksa…',true);
    hashOf(pw).then(function(h){
      state.busy=false;$('skOk').disabled=false;
      if(samaAman(h,HASH)){
        state.salah=0;tandaiTerbuka();var cb=state.cb;tutup();if(cb)cb();
      }else{
        state.salah++;
        if(state.salah>=MAX_SALAH){state.salah=0;state.kunciSampai=Date.now()+JEDA_MS;pesan('Password salah. Coba lagi dalam '+(JEDA_MS/1000)+' detik.');}
        else pesan('Password salah.');
        var b=shell.querySelector('.sk-box');b.classList.remove('sk-shake');void b.offsetWidth;b.classList.add('sk-shake');
        $('skPass').select();
      }
    }).catch(function(){state.busy=false;$('skOk').disabled=false;pesan('Gagal memeriksa password di peramban ini.');});
  }

  /* minta(namaFitur, lanjut): jalankan lanjut() bila sudah terbuka, bila belum tampilkan dialog password. */
  function minta(nama,lanjut){
    if(terbuka()){lanjut();return;}
    build();
    state.cb=lanjut;
    $('skTitle').textContent=(nama||'Fitur')+' Terkunci';
    $('skDesc').textContent='Masukkan password untuk membuka '+(nama||'fitur ini')+'. Cukup sekali selama aplikasi tetap terbuka.';
    pesan('');$('skPass').value='';$('skPass').type='password';
    shell.classList.add('open');shell.setAttribute('aria-hidden','false');
    setTimeout(function(){try{$('skPass').focus();}catch(_e){}},60);
  }

  window.sobatKunci={minta:minta,terbuka:terbuka};
})();
