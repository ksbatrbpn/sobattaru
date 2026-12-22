/*
 * SOBAT TARU — dashboard pengelola (dashboard.html).
 *
 * Login memakai akun yang sama dengan fitur cetak (js/akses-cetak.js). Semua data dibaca dan diubah
 * lewat Apps Script (apps-script/akses-cetak.gs, aksi dash_*), yang memeriksa ulang hak akun:
 *   - Profil pegawai (Pegawai Kantah, Peta Analisis, Telaah Spasial, Semua): tab Bidang Bermasalah.
 *   - Profil Admin (dan pemilik Apps Script): juga Ringkasan infografis, Pengguna & Akses, Buku Tamu.
 */
(function(){
  'use strict';
  var A=window.sobatAkses;
  var KECAMATAN=['Taliwang','Brang Ene','Brang Rea','Seteluk','Poto Tano','Jereweh','Maluk','Sekongkang'];
  var BM_STATUS=['Sengketa','Konflik','Perkara','Blokir','Sita','Lainnya'];
  var IZIN_NAMA={ringkas:'Cetak Ringkas',lengkap:'Cetak lengkap & 1 Halaman',analisis:'Peta Analisis',telaah:'Peta Telaah Spasial',bermasalah:'Lihat bidang bermasalah',bm_edit:'Dashboard & ubah bidang bermasalah',admin:'Dashboard admin'};
  var BULAN=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];

  var D=null,tabAktif='',cari={akses:'',tamu:'',bm:''},filterTamu='semua',filterBm='aktif',sibuk=false;

  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function angka(n){return Number(n||0).toLocaleString('id-ID');}
  function tglPendek(iso){if(!iso)return '–';var d=new Date(iso);if(isNaN(d))return esc(iso);return d.toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});}
  function tglJam(iso){if(!iso)return '–';var d=new Date(iso);if(isNaN(d))return esc(iso);return d.toLocaleString('id-ID',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});}
  function labelBulan(k){var p=String(k).split('-');return BULAN[Number(p[1])-1]+(p[1]==='01'?' '+p[0].slice(2):'');}
  function labelBulanPanjang(k){var p=String(k).split('-');return BULAN[Number(p[1])-1]+' '+p[0];}
  function labelHari(k){var p=String(k).split('-');return Number(p[2])+' '+BULAN[Number(p[1])-1];}

  var toastT=null;
  function toast(t,err){var el=$('dbToast');el.textContent=t;el.className='toast on'+(err?' err':'');clearTimeout(toastT);toastT=setTimeout(function(){el.className='toast';},err?5000:3000);}

  /* ---------- Panggilan Apps Script ---------- */
  function kirim(body){
    return A.kirim(body).then(function(j){
      if(!j||!j.ok){
        var m=(j&&j.pesan)||'Permintaan gagal.';
        if(/Sesi Google berakhir|masuk dengan Google/i.test(m)){A.tokenBasi();layarMasuk('Sesi Google berakhir. Silakan masuk lagi.');}
        var e=new Error(m);e.server=true;throw e;
      }
      return j;
    },function(e){
      if(e&&e.message==='belum-masuk'){layarMasuk();var x=new Error('Silakan masuk dengan Google terlebih dahulu.');x.server=true;throw x;}
      throw new Error('Tidak dapat menghubungi Google Sheet. Periksa koneksi internet.');
    });
  }

  /* ---------- Layar awal ---------- */
  var G_SVG='<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
  function setMain(html){$('dbMain').innerHTML=html;}
  function headerAkun(){
    var s=A.akunDrive();
    $('dbAkun').hidden=!s;$('dbKeluar').hidden=!s;$('dbMuat').hidden=!D;
    if(s)$('dbAkun').innerHTML='<i class="fas fa-user-circle" aria-hidden="true"></i>'+esc(s.email)+' <b>'+esc(D&&D.saya?D.saya.profil:s.profil)+'</b>';
  }
  function layarMasuk(pesan){
    D=null;$('dbTabs').hidden=true;headerAkun();
    setMain('<section class="card center"><div class="ico"><i class="fas fa-user-shield" aria-hidden="true"></i></div><h1>Dashboard SOBAT TARU</h1>'+
      '<p>Khusus pegawai Kantor Pertanahan yang terdaftar di sheet Akses. Masuk dengan akun Google yang sama dengan akun cetak.</p>'+
      '<p class="merr" id="dbMsg">'+esc(pesan||'')+'</p>'+
      '<button type="button" class="btn primary gbtn" id="dbMasuk"><span style="display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#fff">'+G_SVG+'</span>Masuk dengan Google</button></section>');
    A.muatGis().catch(function(){});
    $('dbMasuk').addEventListener('click',function(){
      var b=this;b.disabled=true;$('dbMsg').textContent='';
      A.masukGoogle(false).then(function(){muat();}).catch(function(e){b.disabled=false;$('dbMsg').textContent=A.pesanMasuk(e);});
    });
  }
  function layarTolak(pesan){
    D=null;$('dbTabs').hidden=true;headerAkun();
    setMain('<section class="card center"><div class="ico warn"><i class="fas fa-lock" aria-hidden="true"></i></div><h1>Belum punya akses dashboard</h1>'+
      '<p>'+esc(pesan)+'</p><p>Minta admin SOBAT TARU menambahkan email Anda dengan profil pegawai.</p>'+
      '<div class="mact" style="justify-content:center"><button type="button" class="btn" id="dbGanti">Ganti akun</button><a class="btn primary" href="./">Kembali ke peta</a></div></section>');
    $('dbGanti').addEventListener('click',function(){A.keluar();A.masukGoogle(true).then(muat).catch(function(e){toast(A.pesanMasuk(e),true);});});
  }
  function layarGagal(pesan){
    setMain('<section class="card center"><div class="ico warn"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i></div><h1>Data belum terbaca</h1><p>'+esc(pesan)+'</p>'+
      '<div class="mact" style="justify-content:center"><button type="button" class="btn primary" id="dbUlang">Coba lagi</button></div></section>');
    $('dbUlang').addEventListener('click',muat);
  }

  /* ---------- Muat data ---------- */
  function muat(){
    if(!A||!A.aktif()){layarGagal('Layanan akses (Apps Script) belum diatur.');return;}
    if(!A.akunDrive()){layarMasuk();return;}
    if(sibuk)return;sibuk=true;
    var tombol=$('dbMuat');tombol.disabled=true;
    if(!D)setMain('<section class="card center"><div class="ico"><i class="fas fa-circle-notch fa-spin" aria-hidden="true"></i></div><h1>Memuat dashboard…</h1><p>Membaca Google Sheet SOBAT TARU.</p></section>');
    kirim({aksi:'dash_muat'}).then(function(j){
      sibuk=false;tombol.disabled=false;D=j;
      if(!tabAktif||(!D.saya.admin&&tabAktif!=='bm'))tabAktif=D.saya.admin?'ringkasan':'bm';
      headerAkun();render();
    }).catch(function(e){
      sibuk=false;tombol.disabled=false;
      if(/khusus akun pegawai|khusus admin/i.test(e.message)){layarTolak(e.message);return;}
      if(!A.akunDrive())return;
      if(D)toast(e.message,true);else layarGagal(e.message);
    });
  }

  /* ---------- Tab ---------- */
  function daftarTab(){
    var t=[];
    if(D.saya.admin){
      t.push(['ringkasan','fa-chart-bar','Ringkasan','']);
      t.push(['akses','fa-user-cog','Pengguna & Akses',D.akses.length]);
      t.push(['tamu','fa-address-book','Buku Tamu',D.tamu.length]);
    }
    var aktif=(D.bm.daftar||[]).filter(function(r){return !r.selesai;}).length;
    t.push(['bm','fa-exclamation-triangle','Bidang Bermasalah',aktif]);
    return t;
  }
  function render(){
    var nav=$('dbTabs');nav.hidden=false;
    nav.innerHTML=daftarTab().map(function(t){return '<button type="button" class="tab" role="tab" data-tab="'+t[0]+'" aria-selected="'+(t[0]===tabAktif)+'"><i class="fas '+t[1]+'" aria-hidden="true"></i>'+t[2]+(t[3]!==''?' <span class="n">'+angka(t[3])+'</span>':'')+'</button>';}).join('');
    if(tabAktif==='ringkasan')renderRingkasan();
    else if(tabAktif==='akses')renderAkses();
    else if(tabAktif==='tamu')renderTamu();
    else renderBm();
  }
  $('dbTabs').addEventListener('click',function(e){var b=e.target.closest('[data-tab]');if(!b)return;tabAktif=b.getAttribute('data-tab');render();window.scrollTo(0,0);});

  /* ---------- Grafik ---------- */
  function skala(max){
    if(max<=4)return {top:Math.max(1,max),step:1};
    var raw=max/4,p=Math.pow(10,Math.floor(Math.log10(raw))),m=raw/p,step=(m<=1?1:m<=2?2:m<=2.5?2.5:m<=5?5:10)*p;
    return {top:Math.ceil(max/step)*step,step:step};
  }
  // data: [[label, nilai, tooltip]], labelSetiap: tampilkan label sumbu x tiap n batang
  function kolom(data,satuan,labelSetiap){
    if(!data.length||!data.some(function(d){return d[1]>0;}))return '<div class="empty">Belum ada data.</div>';
    var max=Math.max.apply(null,data.map(function(d){return d[1];})),s=skala(max),ax='';
    for(var v=0;v<=s.top;v+=s.step){var y=100-v/s.top*100;ax+='<div class="ax" style="top:'+y+'%"><span>'+angka(v)+'</span></div>';}
    var cols=data.map(function(d){
      var h=d[1]/s.top*100;
      return '<div class="c'+(d[1]?'':' zero')+'" tabindex="0" data-tip="'+esc((d[2]||d[0])+': '+angka(d[1])+' '+satuan)+'"><i style="height:'+h.toFixed(2)+'%"></i></div>';
    }).join('');
    var n=labelSetiap||1;
    var xl=data.map(function(d,i){return '<span>'+((i%n===0||i===data.length-1&&n===1)?esc(d[0]):'')+'</span>';}).join('');
    return '<div class="cols" role="img" aria-label="Diagram batang">'+ax+cols+'</div><div class="xl" aria-hidden="true">'+xl+'</div>';
  }
  function batang(data,satuan){
    if(!data||!data.length)return '<div class="empty">Belum ada data.</div>';
    var max=Math.max.apply(null,data.map(function(d){return d[1];}))||1;
    return '<div class="hb">'+data.map(function(d){
      return '<span class="k" title="'+esc(d[0])+'">'+esc(d[0])+'</span><span class="t" data-tip="'+esc(d[0]+': '+angka(d[1])+' '+satuan)+'"><i style="width:'+(d[1]/max*100).toFixed(2)+'%"></i></span><span class="v">'+angka(d[1])+'</span>';
    }).join('')+'</div>';
  }
  function tile(label,nilai,ket){return '<div class="tile"><div class="l">'+esc(label)+'</div><div class="v">'+nilai+'</div>'+(ket?'<div class="d">'+ket+'</div>':'')+'</div>';}
  function kartu(ikon,judul,sub,isi){return '<section class="card"><h2><i class="fas '+ikon+'" aria-hidden="true"></i>'+esc(judul)+'</h2>'+(sub?'<p class="sub">'+sub+'</p>':'')+isi+'</section>';}

  // Tooltip untuk batang (hover dan fokus keyboard)
  var tip=$('dbTip');
  function tampilTip(el,x,y){tip.textContent=el.getAttribute('data-tip');tip.hidden=false;var w=tip.offsetWidth;tip.style.left=Math.max(6,Math.min(window.innerWidth-w-6,x-w/2))+'px';tip.style.top=Math.max(6,y-38)+'px';}
  document.addEventListener('mousemove',function(e){var el=e.target.closest&&e.target.closest('[data-tip]');if(!el){tip.hidden=true;return;}tampilTip(el,e.clientX,e.clientY);});
  document.addEventListener('focusin',function(e){var el=e.target.closest&&e.target.closest('[data-tip]');if(!el){tip.hidden=true;return;}var r=el.getBoundingClientRect();tampilTip(el,r.left+r.width/2,r.top);});
  document.addEventListener('focusout',function(){tip.hidden=true;});
  document.addEventListener('touchstart',function(e){var el=e.target.closest&&e.target.closest('[data-tip]');if(!el){tip.hidden=true;return;}var r=el.getBoundingClientRect();tampilTip(el,r.left+r.width/2,r.top);},{passive:true});

  /* ---------- Ringkasan (infografis) ---------- */
  function blokRekap(r,judul,ikon,satuan){
    var bulan=r.perBulan.map(function(b){return [labelBulan(b[0]),b[1],labelBulanPanjang(b[0])];});
    return '<div class="tiles">'+tile('Total '+satuan,angka(r.total))+tile('Bulan ini',angka(r.bulanIni))+tile('30 hari terakhir',angka(r.hari30))+(r.luas?tile('Total luas tercatat',angka(Math.round(r.luas/1000)/10)+' <small style="font-size:14px">ha</small>'):'')+'</div>'+
      '<div class="grid3">'+kartu(ikon,judul+' per bulan','12 bulan terakhir',kolom(bulan,satuan))+
      kartu('fa-map-marker-alt','Per kecamatan','',batang(r.perKecamatan,satuan))+'</div>'+
      '<div class="grid2" style="margin-top:16px">'+kartu('fa-user-tie','Petugas terbanyak','',batang(r.perPetugas,satuan))+kartu('fa-home','Desa/kelurahan terbanyak','',batang(r.perDesa,satuan))+'</div>';
  }
  function renderRingkasan(){
    var s=D.statistik,k=s.kunjungan,a=k.akun,har=k.harian;
    var hariIni=har.length?har[har.length-1]:{kunjungan:0,masuk:0},k30=0,m30=0;
    har.slice(-30).forEach(function(h){k30+=h.kunjungan;m30+=h.masuk;});
    var setiap=Math.ceil(har.length/8);
    var grafKunjungan=kolom(har.map(function(h){return [labelHari(h.tgl),h.kunjungan,labelHari(h.tgl)+' (HP '+angka(h.hp)+', desktop '+angka(h.desktop)+')'];}),'kunjungan',setiap);
    var grafMasuk=kolom(har.map(function(h){return [labelHari(h.tgl),h.masuk,labelHari(h.tgl)];}),'login',setiap);
    var html=
      '<h2 class="sec-title">Kunjungan umum <small>diperbarui '+esc(tglJam(s.dibuat))+'</small></h2>'+
      '<div class="tiles">'+tile('Kunjungan hari ini',angka(hariIni.kunjungan))+tile('Kunjungan 30 hari',angka(k30),k.total?'Total '+angka(k.total)+(k.totalHp?' • '+Math.round(k.totalHp/k.total*100)+'% dari HP':''):'')+
        tile('Akun pernah masuk',angka(a.total),angka(a.masukTotal)+' kali masuk')+tile('Akun aktif 7 hari',angka(a.aktif7),angka(a.aktif30)+' akun dalam 30 hari')+'</div>'+
      '<div class="grid2">'+kartu('fa-eye','Kunjungan harian','60 hari terakhir. Satu kunjungan = satu sesi peramban membuka SOBAT TARU, tanpa data pribadi.'+(k.sejak?' Tercatat sejak '+esc(tglPendek(k.sejak))+'.':' Mulai tercatat setelah pembaruan ini.'),grafKunjungan)+
        kartu('fa-sign-in-alt','Login harian','Akun Google yang masuk per hari.'+(k.masukSejak?' Tercatat sejak '+esc(tglPendek(k.masukSejak))+'.':' Mulai tercatat setelah pembaruan ini.'),grafMasuk)+'</div>'+
      '<div class="grid2" style="margin-top:16px">'+kartu('fa-users','Akun menurut profil','Dari Buku Tamu (profil saat terakhir masuk).',batang(a.perProfil,'akun'))+
        kartu('fa-user-plus','Akun baru per bulan','Pertama kali masuk.',kolom(a.baruPerBulan.map(function(b){return [labelBulan(b[0]),b[1],labelBulanPanjang(b[0])];}),'akun baru'))+'</div>'+
      '<h2 class="sec-title">Telaah Spasial</h2>'+blokRekap(s.telaah,'Telaah Spasial','fa-layer-group','telaah')+
      '<h2 class="sec-title">Peta Analisis</h2>'+blokRekap(s.analisis,'Peta Analisis','fa-map','peta')+
      '<h2 class="sec-title">Cetak lainnya & bidang bermasalah</h2>'+
      '<div class="grid2">'+kartu('fa-print','Cetak ringkas & lengkap','Total '+angka(s.umum.total)+' cetakan, '+angka(s.umum.bulanIni)+' bulan ini.',batang(s.umum.perJenis,'cetakan'))+
        kartu('fa-exclamation-triangle','Bidang bermasalah belum selesai',angka(s.bm.aktif)+' bidang aktif, '+angka(s.bm.selesai)+' selesai.',batang(s.bm.perStatus,'bidang'))+'</div>';
    setMain(html);
  }

  /* ---------- Pengguna & Akses ---------- */
  function badgeProfil(p){var c=p==='Admin'?'amber':p==='Diblokir'?'red':p==='Umum'||!p?'gray':'';return '<span class="badge '+c+'">'+esc(p||'Umum')+'</span>';}
  function renderAkses(){
    var tutup=D.pengaturan.umumDitutup,q=cari.akses.toLowerCase();
    var rows=D.akses.filter(function(r){return !q||(r.email+' '+r.nama+' '+r.profil+' '+r.catatan).toLowerCase().indexOf(q)>=0;});
    var html='<section class="card'+(tutup?' alert':'')+'"><div class="switch-row"><div class="txt"><h2><i class="fas fa-globe" aria-hidden="true"></i>Layanan cetak untuk Umum</h2>'+
      '<p class="sub" style="margin:0">Akun Google yang <b>tidak terdaftar</b> di daftar di bawah berprofil Umum (Cetak Ringkas dan tanda bidang bermasalah). Saat ditutup, akun Umum tidak dapat mencetak apa pun, tidak melihat tanda bidang bermasalah, dan tidak dapat mengambil SHP dari Drive. Pegawai terdaftar tidak terpengaruh, dan peta tetap dapat dilihat semua orang.</p></div>'+
      '<span class="state '+(tutup?'closed':'open')+'"><i class="fas '+(tutup?'fa-lock':'fa-lock-open')+'" aria-hidden="true"></i>'+(tutup?'Ditutup':'Terbuka')+'</span>'+
      '<button type="button" class="btn '+(tutup?'primary':'danger')+'" id="dbUmum">'+(tutup?'Buka layanan cetak untuk Umum':'Tutup layanan cetak untuk Umum')+'</button></div></section>'+
      '<section class="card"><h2><i class="fas fa-user-cog" aria-hidden="true"></i>Pengguna terdaftar</h2><p class="sub">Isi sheet <b>Akses</b>. Menghapus pengguna mengembalikannya ke profil Umum.</p>'+
      '<div class="tools"><input class="inp grow" id="dbCariAkses" type="search" placeholder="Cari email, nama, profil…" value="'+esc(cari.akses)+'"><button type="button" class="btn primary" id="dbTambahAkses"><i class="fas fa-user-plus" aria-hidden="true"></i>Tambah pengguna</button></div>'+
      (rows.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Email</th><th>Nama</th><th>Profil</th><th>Aktif</th><th>Catatan</th><th></th></tr></thead><tbody>'+
        rows.map(function(r){return '<tr><td data-l="Email" class="em">'+esc(r.email)+'</td><td data-l="Nama">'+esc(r.nama||'–')+'</td><td data-l="Profil">'+badgeProfil(r.profil)+'</td>'+
          '<td data-l="Aktif">'+(r.aktif?'<span class="badge">Aktif</span>':'<span class="badge gray">Nonaktif</span>')+'</td><td data-l="Catatan" class="mut">'+esc(r.catatan||'')+'</td>'+
          '<td class="act"><button type="button" class="btn sm" data-ubah-akses="'+esc(r.email)+'"><i class="fas fa-pen" aria-hidden="true"></i>Ubah</button></td></tr>';}).join('')+'</tbody></table></div>'
        :'<div class="empty">'+(q?'Tidak ada yang cocok.':'Belum ada pengguna terdaftar.')+'</div>')+
      '</section>'+
      '<section class="card"><h2><i class="fas fa-info-circle" aria-hidden="true"></i>Hak tiap profil</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Profil</th><th>Hak</th></tr></thead><tbody>'+
        ['Umum'].concat(D.profilPilihan).map(function(p){return '<tr><td data-l="Profil">'+badgeProfil(p)+'</td><td data-l="Hak" class="mut">'+(D.izinProfil[p]||[]).map(function(i){return esc(IZIN_NAMA[i]||i);}).join(', ')+'</td></tr>';}).join('')+
      '</tbody></table></div></section>';
    setMain(html);
    $('dbCariAkses').addEventListener('input',function(){cari.akses=this.value;var pos=this.selectionStart;renderAkses();var i=$('dbCariAkses');i.focus();try{i.setSelectionRange(pos,pos);}catch(_e){}});
    $('dbTambahAkses').addEventListener('click',function(){formAkses(null);});
    $('dbUmum').addEventListener('click',function(){
      var tutupBaru=!D.pengaturan.umumDitutup;
      konfirmasi(tutupBaru?'Tutup layanan cetak untuk Umum?':'Buka layanan cetak untuk Umum?',
        tutupBaru?'Semua akun yang tidak terdaftar di sheet Akses tidak akan bisa mencetak (termasuk Cetak Ringkas), tidak melihat tanda bidang bermasalah, dan tidak dapat mengambil SHP dari Drive sampai dibuka lagi. Pegawai terdaftar tidak terpengaruh.':'Akun yang tidak terdaftar kembali dapat Cetak Ringkas dan melihat tanda bidang bermasalah.',
        tutupBaru?'Tutup layanan cetak':'Buka layanan cetak',tutupBaru,function(){
          return kirim({aksi:'dash_pengaturan',umumDitutup:tutupBaru}).then(function(j){D.pengaturan=j.pengaturan;renderAkses();toast(tutupBaru?'Layanan cetak untuk Umum ditutup.':'Layanan cetak untuk Umum dibuka.');});
        });
    });
    $('dbMain').querySelectorAll('[data-ubah-akses]').forEach(function(b){b.addEventListener('click',function(){var e=b.getAttribute('data-ubah-akses');formAkses(D.akses.filter(function(r){return r.email===e;})[0]);});});
  }
  function formAkses(r,isian){
    var baru=!r;r=r||isian||{email:'',nama:'',profil:'Pegawai Kantah',aktif:true,catatan:''};
    var opsi=D.profilPilihan.map(function(p){return '<option'+(p===r.profil?' selected':'')+'>'+esc(p)+'</option>';}).join('');
    modal('<h3 id="dbModalJudul">'+(baru?'Tambah pengguna':'Ubah akses pengguna')+'</h3><p class="sub">'+(baru?'Email baru langsung mendapat hak sesuai profil saat masuk berikutnya.':'Perubahan berlaku paling lambat 10 menit di perangkat pengguna.')+'</p>'+
      '<div class="form"><label class="full">Email Google<input class="inp" id="fEmail" type="email" autocomplete="off" value="'+esc(r.email)+'"'+(baru?'':' readonly')+' placeholder="nama@gmail.com"></label>'+
      '<label>Nama<input class="inp" id="fNama" maxlength="80" value="'+esc(r.nama)+'"></label>'+
      '<label>Profil<select class="sel" id="fProfil">'+opsi+'</select></label>'+
      '<p class="izin-list" id="fIzin"></p>'+
      '<label class="full">Catatan<input class="inp" id="fCatatan" maxlength="200" value="'+esc(r.catatan)+'" placeholder="mis. Seksi Penataan, Hak, dll."></label>'+
      '<label class="cek full"><input type="checkbox" id="fAktif"'+(r.aktif!==false?' checked':'')+'> Aktif (tidak dicentang = kembali ke hak Umum tanpa menghapus baris)</label></div>'+
      '<div class="merr" id="fErr"></div>'+
      '<div class="mact">'+(baru?'':'<button type="button" class="btn danger left" id="fHapus"><i class="fas fa-trash" aria-hidden="true"></i>Hapus</button>')+
      '<button type="button" class="btn" data-tutup>Batal</button><button type="button" class="btn primary" id="fSimpan">Simpan</button></div>');
    function izin(){var p=$('fProfil').value;$('fIzin').textContent='Hak: '+(D.izinProfil[p]||[]).map(function(i){return IZIN_NAMA[i]||i;}).join(', ');}
    $('fProfil').addEventListener('change',izin);izin();
    $('fSimpan').addEventListener('click',function(){
      var email=$('fEmail').value.trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)){$('fErr').textContent='Alamat email tidak valid.';return;}
      if(baru&&D.akses.some(function(x){return x.email===email;})){$('fErr').textContent='Email ini sudah terdaftar. Ubah dari daftar.';return;}
      var saya=D.saya.email===email&&!D.saya.pemilik&&($('fProfil').value!=='Admin'||!$('fAktif').checked);
      var jalan=function(){return simpanModal(this,kirim({aksi:'dash_akses_simpan',email:email,nama:$('fNama').value,profil:$('fProfil').value,aktif:$('fAktif').checked,catatan:$('fCatatan').value}).then(function(j){D.akses=j.akses;tutupModal();render();toast('Akses '+email+' disimpan.');}));}.bind(this);
      if(saya){$('fErr').textContent='Ini akun Anda sendiri: menyimpan akan mencabut hak admin Anda. Tekan Simpan sekali lagi untuk tetap melanjutkan.';if(this.dataset.yakin){jalan();}else this.dataset.yakin='1';return;}
      jalan();
    });
    if(!baru)$('fHapus').addEventListener('click',function(){
      konfirmasi('Hapus '+r.email+'?','Baris di sheet Akses dihapus dan akun kembali ke profil Umum.','Hapus',true,function(){
        return kirim({aksi:'dash_akses_hapus',email:r.email}).then(function(j){D.akses=j.akses;render();toast('Akses '+r.email+' dihapus.');});
      });
    });
  }

  /* ---------- Buku Tamu ---------- */
  function renderTamu(){
    var q=cari.tamu.toLowerCase(),semua=D.tamu;
    var rows=semua.filter(function(r){
      if(filterTamu==='blokir'&&r.status!=='Blokir')return false;
      if(filterTamu==='umum'&&r.profil&&r.profil!=='Umum')return false;
      return !q||(r.email+' '+r.nama+' '+r.profil+' '+r.catatan).toLowerCase().indexOf(q)>=0;
    });
    var tampil=rows.slice(0,300),terdaftar={};D.akses.forEach(function(a){terdaftar[a.email]=a.profil;});
    var html='<section class="card"><h2><i class="fas fa-address-book" aria-hidden="true"></i>Buku Tamu</h2><p class="sub">Semua akun Google yang pernah masuk. <b>Blokir akun ini</b> hanya untuk satu akun: akun itu tidak dapat mencetak apa pun, tidak melihat tanda bidang bermasalah, dan tidak dapat mengambil SHP dari Drive, termasuk bila ia pegawai terdaftar.</p>'+
      '<div class="tools"><input class="inp grow" id="dbCariTamu" type="search" placeholder="Cari email atau nama…" value="'+esc(cari.tamu)+'">'+
      '<select class="sel" id="dbFilterTamu"><option value="semua"'+(filterTamu==='semua'?' selected':'')+'>Semua akun</option><option value="umum"'+(filterTamu==='umum'?' selected':'')+'>Hanya Umum</option><option value="blokir"'+(filterTamu==='blokir'?' selected':'')+'>Diblokir</option></select>'+
      '<button type="button" class="btn danger" id="dbBlokirBaru"><i class="fas fa-ban" aria-hidden="true"></i>Blokir akun lain</button></div>'+
      (tampil.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Email</th><th>Nama</th><th>Profil</th><th>Terakhir masuk</th><th>Masuk</th><th>Status</th><th></th></tr></thead><tbody>'+
        tampil.map(function(r){
          var blok=r.status==='Blokir',pf=terdaftar[r.email]||'Umum';
          return '<tr><td data-l="Email" class="em">'+esc(r.email)+'</td><td data-l="Nama">'+esc(r.nama||'–')+'</td><td data-l="Profil">'+badgeProfil(pf)+'</td>'+
            '<td data-l="Terakhir masuk" class="mut">'+tglJam(r.terakhir)+'</td><td data-l="Masuk" class="num">'+angka(r.jumlah)+'×</td>'+
            '<td data-l="Status">'+(blok?'<span class="badge red"><i class="fas fa-ban" aria-hidden="true"></i>Blokir</span>':'<span class="badge">Izinkan</span>')+'</td>'+
            '<td class="act">'+(terdaftar[r.email]?'':'<button type="button" class="btn sm" data-jadikan="'+esc(r.email)+'" title="Tambahkan ke sheet Akses"><i class="fas fa-user-plus" aria-hidden="true"></i>Beri akses</button> ')+
            '<button type="button" class="btn sm'+(blok?'':' danger')+'" data-status="'+esc(r.email)+'" data-ke="'+(blok?'Izinkan':'Blokir')+'">'+(blok?'Buka blokir':'Blokir akun ini')+'</button></td></tr>';
        }).join('')+'</tbody></table></div>'+(rows.length>tampil.length?'<div class="more">Menampilkan 300 dari '+angka(rows.length)+' akun. Persempit dengan pencarian.</div>':'')
        :'<div class="empty">'+(semua.length?'Tidak ada yang cocok.':'Belum ada akun yang masuk.')+'</div>')+'</section>';
    setMain(html);
    $('dbCariTamu').addEventListener('input',function(){cari.tamu=this.value;var pos=this.selectionStart;renderTamu();var i=$('dbCariTamu');i.focus();try{i.setSelectionRange(pos,pos);}catch(_e){}});
    $('dbFilterTamu').addEventListener('change',function(){filterTamu=this.value;renderTamu();});
    $('dbBlokirBaru').addEventListener('click',formBlokir);
    $('dbMain').querySelectorAll('[data-status]').forEach(function(b){b.addEventListener('click',function(){
      var email=b.getAttribute('data-status'),ke=b.getAttribute('data-ke');
      if(ke==='Blokir'&&(email===D.saya.email)){toast('Akun Anda sendiri tidak dapat diblokir.',true);return;}
      konfirmasi((ke==='Blokir'?'Blokir ':'Buka blokir ')+email+'?',ke==='Blokir'?'Akun ini tidak akan dapat mencetak apa pun, tidak melihat tanda bidang bermasalah, dan tidak dapat mengambil SHP dari Drive.':'Akun kembali mendapat hak sesuai profilnya.',ke==='Blokir'?'Blokir akun ini':'Buka blokir',ke==='Blokir',function(){
        return kirim({aksi:'dash_tamu_status',email:email,status:ke}).then(function(j){D.tamu=j.tamu;render();toast(email+(ke==='Blokir'?' diblokir.':' dibuka blokirnya.'));});
      });
    });});
    $('dbMain').querySelectorAll('[data-jadikan]').forEach(function(b){b.addEventListener('click',function(){
      var e=b.getAttribute('data-jadikan'),t=D.tamu.filter(function(x){return x.email===e;})[0]||{};
      formAkses(null,{email:e,nama:t.nama||'',profil:'Pegawai Kantah',aktif:true,catatan:''});
    });});
  }
  function formBlokir(){
    modal('<h3 id="dbModalJudul">Blokir akun lain</h3><p class="sub">Untuk akun yang perlu diblokir sebelum pernah masuk. Akun itu tidak dapat mencetak, tidak melihat tanda bidang bermasalah, dan tidak dapat mengambil SHP dari Drive. Akun yang sudah ada di daftar cukup diblokir dari tabel.</p>'+
      '<div class="form"><label class="full">Email Google<input class="inp" id="fEmail" type="email" autocomplete="off" placeholder="nama@gmail.com"></label>'+
      '<label class="full">Alasan (opsional)<input class="inp" id="fCatatan" maxlength="200"></label></div><div class="merr" id="fErr"></div>'+
      '<div class="mact"><button type="button" class="btn" data-tutup>Batal</button><button type="button" class="btn primary" id="fSimpan" style="background:var(--red);border-color:var(--red)">Blokir akun ini</button></div>');
    $('fSimpan').addEventListener('click',function(){
      var email=$('fEmail').value.trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)){$('fErr').textContent='Alamat email tidak valid.';return;}
      if(email===D.saya.email){$('fErr').textContent='Akun Anda sendiri tidak dapat diblokir.';return;}
      simpanModal(this,kirim({aksi:'dash_tamu_status',email:email,status:'Blokir',catatan:$('fCatatan').value}).then(function(j){D.tamu=j.tamu;tutupModal();render();toast(email+' diblokir.');}));
    });
  }

  /* ---------- Bidang bermasalah ---------- */
  function renderBm(){
    var bm=D.bm;
    if(!bm.siap){setMain(kartu('fa-exclamation-triangle','Bidang Bermasalah','', '<div class="empty">'+esc(bm.pesan||'File Bidang Bermasalah belum dipasang.')+'</div>'));return;}
    var q=cari.bm.toLowerCase(),semua=bm.daftar;
    var rows=semua.filter(function(r){
      if(filterBm==='aktif'&&r.selesai)return false;
      if(filterBm==='selesai'&&!r.selesai)return false;
      return !q||(r.nib+' '+r.kecamatan+' '+r.desa+' '+r.status+' '+r.ket+' '+r.oleh).toLowerCase().indexOf(q)>=0;
    }).slice().reverse();
    var tampil=rows.slice(0,300),aktif=semua.filter(function(r){return !r.selesai;}).length;
    var html='<section class="card"><h2><i class="fas fa-exclamation-triangle" aria-hidden="true"></i>Bidang Bermasalah</h2>'+
      '<p class="sub">Isi sheet <b>Bidang Bermasalah</b>: '+angka(aktif)+' bidang aktif, '+angka(semua.length-aktif)+' selesai. Bidang dicocokkan dengan SHP dari 5 digit terakhir NIB + Desa/Kelurahan + Kecamatan, jadi nama wilayah harus sama dengan di SHP. Centang <b>Selesai</b> bila masalahnya sudah selesai.</p>'+
      '<div class="tools"><input class="inp grow" id="dbCariBm" type="search" placeholder="Cari NIB, desa, kecamatan, status…" value="'+esc(cari.bm)+'">'+
      '<select class="sel" id="dbFilterBm"><option value="aktif"'+(filterBm==='aktif'?' selected':'')+'>Belum selesai</option><option value="selesai"'+(filterBm==='selesai'?' selected':'')+'>Selesai</option><option value="semua"'+(filterBm==='semua'?' selected':'')+'>Semua</option></select>'+
      '<button type="button" class="btn primary" id="dbTambahBm"><i class="fas fa-plus" aria-hidden="true"></i>Tambah bidang</button></div>'+
      (tampil.length?'<div class="tbl-wrap"><table class="tbl"><thead><tr><th>NIB</th><th>Desa/Kelurahan</th><th>Kecamatan</th><th>Status</th><th>Keterangan</th><th>Dicatat</th><th></th></tr></thead><tbody>'+
        tampil.map(function(r){
          return '<tr><td data-l="NIB" class="em">'+esc(r.nib)+'</td><td data-l="Desa/Kel.">'+esc(r.desa)+'</td><td data-l="Kecamatan">'+esc(r.kecamatan)+'</td>'+
            '<td data-l="Status">'+(r.selesai?'<span class="badge gray"><i class="fas fa-check" aria-hidden="true"></i>Selesai</span> ':'')+'<span class="badge '+(r.selesai?'gray':'red')+'">'+esc(r.status||'–')+'</span></td>'+
            '<td data-l="Keterangan" class="mut">'+esc(r.ket||'')+'</td><td data-l="Dicatat" class="mut">'+esc(r.oleh||'')+(r.tanggal?'<br>'+tglPendek(r.tanggal):'')+'</td>'+
            '<td class="act"><button type="button" class="btn sm" data-ubah-bm="'+r.baris+'"><i class="fas fa-pen" aria-hidden="true"></i>Ubah</button></td></tr>';
        }).join('')+'</tbody></table></div>'+(rows.length>tampil.length?'<div class="more">Menampilkan 300 dari '+angka(rows.length)+' baris. Persempit dengan pencarian.</div>':'')
        :'<div class="empty">'+(semua.length?'Tidak ada yang cocok.':'Belum ada bidang bermasalah.')+'</div>')+'</section>';
    setMain(html);
    $('dbCariBm').addEventListener('input',function(){cari.bm=this.value;var pos=this.selectionStart;renderBm();var i=$('dbCariBm');i.focus();try{i.setSelectionRange(pos,pos);}catch(_e){}});
    $('dbFilterBm').addEventListener('change',function(){filterBm=this.value;renderBm();});
    $('dbTambahBm').addEventListener('click',function(){formBm(null);});
    $('dbMain').querySelectorAll('[data-ubah-bm]').forEach(function(b){b.addEventListener('click',function(){var n=Number(b.getAttribute('data-ubah-bm'));formBm(D.bm.daftar.filter(function(r){return r.baris===n;})[0]);});});
  }
  function formBm(r){
    var baru=!r;r=r||{nib:'',kecamatan:'',desa:'',status:'Sengketa',ket:'',selesai:false};
    var desaList={};D.bm.daftar.forEach(function(x){if(x.desa)desaList[x.desa]=1;});
    var status=BM_STATUS.indexOf(r.status)<0&&r.status?BM_STATUS.concat([r.status]):BM_STATUS;
    modal('<h3 id="dbModalJudul">'+(baru?'Tambah bidang bermasalah':'Ubah bidang bermasalah')+'</h3><p class="sub">'+(baru?'Baris baru ditambahkan ke sheet Bidang Bermasalah atas nama Anda.':'Mengubah baris '+r.baris+' di sheet Bidang Bermasalah.')+'</p>'+
      '<div class="form"><label>NIB <span class="hint">cukup 5 digit terakhir</span><input class="inp" id="fNib" inputmode="numeric" maxlength="20" value="'+esc(r.nib)+'"></label>'+
      '<label>Status<select class="sel" id="fStatus">'+status.map(function(s){return '<option'+(s===r.status?' selected':'')+'>'+esc(s)+'</option>';}).join('')+'</select></label>'+
      '<label>Kecamatan<input class="inp" id="fKec" list="dlKec" maxlength="80" value="'+esc(r.kecamatan)+'"></label>'+
      '<label>Desa/Kelurahan <span class="hint">sama dengan di SHP</span><input class="inp" id="fDesa" list="dlDesa" maxlength="80" value="'+esc(r.desa)+'"></label>'+
      '<label class="full">Keterangan <span class="hint">hanya terlihat oleh pegawai</span><textarea class="inp" id="fKet" maxlength="500">'+esc(r.ket)+'</textarea></label>'+
      '<label class="cek full"><input type="checkbox" id="fSelesai"'+(r.selesai?' checked':'')+'> Selesai (bidang tidak lagi ditandai merah di peta)</label></div>'+
      '<datalist id="dlKec">'+KECAMATAN.map(function(k){return '<option value="'+esc(k)+'">';}).join('')+'</datalist>'+
      '<datalist id="dlDesa">'+Object.keys(desaList).sort().map(function(k){return '<option value="'+esc(k)+'">';}).join('')+'</datalist>'+
      '<div class="merr" id="fErr"></div>'+
      '<div class="mact">'+(!baru&&D.saya.admin?'<button type="button" class="btn danger left" id="fHapus"><i class="fas fa-trash" aria-hidden="true"></i>Hapus</button>':'')+
      '<button type="button" class="btn" data-tutup>Batal</button><button type="button" class="btn primary" id="fSimpan">Simpan</button></div>');
    $('fSimpan').addEventListener('click',function(){
      var nib=$('fNib').value.replace(/\D/g,'');
      if(nib.length<5){$('fErr').textContent='NIB minimal 5 digit angka.';return;}
      if(!$('fKec').value.trim()||!$('fDesa').value.trim()){$('fErr').textContent='Kecamatan dan Desa/Kelurahan wajib diisi.';return;}
      simpanModal(this,kirim({aksi:'dash_bm_simpan',baris:baru?0:r.baris,nibLama:baru?'':r.nib,nib:nib,kecamatan:$('fKec').value,desa:$('fDesa').value,status:$('fStatus').value,ket:$('fKet').value,selesai:$('fSelesai').checked})
        .then(function(j){D.bm=j.bm;tutupModal();render();toast('Bidang '+nib+' disimpan.');}));
    });
    if(!baru&&D.saya.admin)$('fHapus').addEventListener('click',function(){
      konfirmasi('Hapus baris NIB '+r.nib+'?','Baris dihapus dari sheet. Untuk masalah yang sudah selesai, lebih baik centang Selesai agar riwayatnya tetap ada.','Hapus',true,function(){
        return kirim({aksi:'dash_bm_hapus',baris:r.baris,nib:r.nib}).then(function(j){D.bm=j.bm;render();toast('Baris dihapus.');});
      });
    });
  }

  /* ---------- Modal ---------- */
  function modal(html){
    var m=$('dbModal');m.querySelector('.modal-box').innerHTML=html;m.hidden=false;
    setTimeout(function(){var f=m.querySelector('input:not([readonly]),select');if(f)try{f.focus();}catch(_e){}},50);
  }
  function tutupModal(){$('dbModal').hidden=true;}
  $('dbModal').addEventListener('click',function(e){if(e.target===this||e.target.closest('[data-tutup]'))tutupModal();});
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!$('dbModal').hidden)tutupModal();});
  function simpanModal(btn,p){
    btn.disabled=true;var err=$('fErr');if(err)err.textContent='';
    return p.catch(function(e){btn.disabled=false;if(err&&!$('dbModal').hidden)err.textContent=e.message;else toast(e.message,true);});
  }
  function konfirmasi(judul,isi,label,bahaya,aksi){
    modal('<h3 id="dbModalJudul">'+esc(judul)+'</h3><p class="sub" style="font-size:13.5px">'+esc(isi)+'</p><div class="merr" id="fErr"></div>'+
      '<div class="mact"><button type="button" class="btn" data-tutup>Batal</button><button type="button" class="btn '+(bahaya?'danger':'primary')+'" id="fYa">'+esc(label)+'</button></div>');
    $('fYa').addEventListener('click',function(){simpanModal(this,aksi().then(tutupModal));});
  }

  /* ---------- Header ---------- */
  $('dbMuat').addEventListener('click',muat);
  $('dbKeluar').addEventListener('click',function(){A.keluar();layarMasuk();});

  if(!A){layarGagal('Modul akses tidak termuat.');return;}
  muat();
})();
