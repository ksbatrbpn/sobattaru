/*
 * SOBAT TARU — muat ZIP Shapefile dari Google Drive kantor.
 *
 * Alur: tombol "Ambil dari Google Drive" → masuk dengan Google (Google Identity Services,
 * token client, scope drive.file) → Google Picker memperlihatkan folder SOBAT TARU →
 * ZIP terpilih diunduh lewat Drive API langsung ke peramban → isinya dibaca:
 *   - ZIP berisi SHP langsung, atau
 *   - ZIP berisi ZIP per kecamatan (bisa bertingkat, mis. "SHP SUMBAWA BARAT.zip" → "TALIWANG.zip").
 * Bila ada lebih dari satu Shapefile, petugas memilih kecamatan yang dimuat. Hasilnya
 * diteruskan ke alur "Unggah SHP/KML" yang sama (input #uploadFile), jadi analisis,
 * Eksplorasi Bidang, Peta Telaah dll. bekerja seperti unggah biasa.
 *
 * Login: bila profil akses cetak aktif (js/akses-cetak.js), tombol ini memakai login Google yang sama
 * dengan profil cetak, jadi tidak perlu masuk dua kali. Apps Script memberi tahu apakah akun itu
 * dibagikan folder SHP; bila tidak, kotak unggah menampilkan pesannya dan tombol Drive dinonaktifkan.
 *
 * Keamanan: tidak ada client secret di sini. Akses dibatasi oleh Google:
 *   1) akun harus terdaftar sebagai Test user di Google Auth Platform (selama status Testing), dan
 *   2) folder Drive harus dibagikan ke akun tersebut.
 * API key dibatasi ke situs https://ksbatrbpn.github.io/sobattaru/* dan ke Drive/Picker API saja.
 * Berkas tidak dikirim ke server lain; diproses di perangkat petugas.
 */
(function(){
  'use strict';

  var CONFIG={
    CLIENT_ID:'215764276450-da9eusoo0cj74jkitj5md7nrlvpideqa.apps.googleusercontent.com',
    API_KEY:'AIzaSyDyhy_CyA-BbscrKr4jbXa3F8WaGQUXzG8',
    APP_ID:'215764276450',
    SCOPE:'https://www.googleapis.com/auth/drive.file',
    FOLDER_ID:'1nVtNV6fEqvFB0taMM7-GJZphP46rFV3u',
    FOLDER_LABEL:'Folder SOBAT TARU'
  };
  var GIS_URL='https://accounts.google.com/gsi/client';
  var GAPI_URL='https://apis.google.com/js/api.js';
  var JSZIP_URL='https://unpkg.com/jszip@3.10.1/dist/jszip.min.js';
  var ZIP_MIME='application/zip,application/x-zip-compressed,application/x-zip,multipart/x-zip';
  var SHP_PARTS=['shp','shx','dbf','prj','cpg'];

  var token=null,tokenExpiry=0,tokenClient=null,userEmail='';
  var catalogs={}; // id+versi → daftar Shapefile (cache di memori untuk sesi ini)
  var scriptPromises={};

  function $(id){return document.getElementById(id);}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function mb(bytes){return bytes<1048576?Math.max(1,Math.round(bytes/1024)).toLocaleString('id-ID')+' KB':(bytes/1048576).toLocaleString('id-ID',{maximumFractionDigits:1})+' MB';}
  function progress(value,text,state){
    if(typeof window.setUploadProgress==='function'){window.setUploadProgress(value,text,state);return;}
    if(state==='error')alert(text);
  }
  function fail(text){
    var box=$('uploadBox');if(box)box.classList.remove('is-processing');
    progress(100,text,'error');
  }
  function busy(on){var box=$('uploadBox');if(box)box.classList.toggle('is-processing',!!on);}

  function loadScript(url,ready){
    if(ready())return Promise.resolve();
    if(scriptPromises[url])return scriptPromises[url];
    scriptPromises[url]=new Promise(function(resolve,reject){
      var s=document.createElement('script');s.src=url;s.async=true;
      s.onload=function(){ready()?resolve():setTimeout(function(){ready()?resolve():reject(new Error('Pustaka '+url+' tidak siap'));},300);};
      s.onerror=function(){delete scriptPromises[url];reject(new Error('Gagal memuat '+url));};
      document.head.appendChild(s);
    });
    return scriptPromises[url];
  }
  function loadGis(){return loadScript(GIS_URL,function(){return !!(window.google&&google.accounts&&google.accounts.oauth2);});}
  function loadPicker(){
    return loadScript(GAPI_URL,function(){return !!window.gapi;}).then(function(){
      if(window.google&&google.picker)return;
      return new Promise(function(resolve,reject){
        gapi.load('picker',{callback:resolve,onerror:function(){reject(new Error('Google Picker gagal dimuat'));},timeout:20000,ontimeout:function(){reject(new Error('Google Picker terlalu lama dimuat'));}});
      });
    });
  }
  function loadJsZip(){return loadScript(JSZIP_URL,function(){return !!(window.JSZip&&JSZip.loadAsync);});}
  // Dimuat lebih awal saat kotak unggah dibuka, agar jendela masuk Google tidak diblokir peramban.
  var preloaded=false;
  function preload(){if(preloaded)return;preloaded=true;loadGis().catch(function(){});loadPicker().catch(function(){});}

  /* ---------- Masuk dengan Google ---------- */
  // Login bersama dengan profil cetak (js/akses-cetak.js) bila modul itu aktif.
  function bersama(){var a=window.sobatAkses;return !!(a&&a.aktif&&a.aktif()&&a.akunDrive);}
  function errAkses(){var e=new Error('akses');e.tanpaAkses=true;return e;}
  function pakaiAkun(akun){
    if(!akun)throw new Error('gagal');
    if(akun.drive===false){token=null;throw errAkses();}
    token=akun.token;tokenExpiry=akun.exp||Date.now()+3600000;userEmail=akun.email||userEmail;
    renderAccount();
    return token;
  }
  function getTokenBersama(){
    var A=window.sobatAkses,akun=A.akunDrive();
    if(!akun)return A.masukGoogle(false).then(function(a){
      // Izin Drive tidak dicentang di layar persetujuan Google: minta sekali lagi pada klik berikutnya.
      if(a&&a.drive!==false&&!a.izinDrive){var e=new Error('izin-drive');throw e;}
      return pakaiAkun(a);
    });
    if(akun.drive===false)return Promise.reject(errAkses());
    if(akun.izinDrive)return Promise.resolve(pakaiAkun(akun));
    return A.mintaIzinDrive().then(function(a){
      if(a&&a.drive!==false&&!a.izinDrive)throw new Error('denied');
      return pakaiAkun(a);
    });
  }
  function getToken(){
    if(bersama())return getTokenBersama();
    if(token&&Date.now()<tokenExpiry-60000)return Promise.resolve(token);
    return loadGis().then(function(){
      return new Promise(function(resolve,reject){
        tokenClient=google.accounts.oauth2.initTokenClient({
          client_id:CONFIG.CLIENT_ID,
          scope:CONFIG.SCOPE,
          callback:function(resp){
            if(!resp||resp.error){reject(new Error(resp&&resp.error==='access_denied'?'denied':(resp&&resp.error)||'gagal'));return;}
            token=resp.access_token;tokenExpiry=Date.now()+(Number(resp.expires_in)||3600)*1000;
            resolve(token);
          },
          error_callback:function(err){reject(new Error(err&&err.type==='popup_closed'?'closed':err&&err.type==='popup_failed_to_open'?'blocked':'gagal'));}
        });
        tokenClient.requestAccessToken({prompt:userEmail?'':'select_account'});
      });
    });
  }
  function fetchEmail(){
    return fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)',{headers:{Authorization:'Bearer '+token}})
      .then(function(r){return r.ok?r.json():null;})
      .then(function(j){userEmail=(j&&j.user&&j.user.emailAddress)||userEmail;renderAccount();})
      .catch(function(){});
  }
  function signOut(){
    if(bersama()){window.sobatAkses.keluar();toast('Sudah keluar dari akun Google.');return;}
    var t=token;token=null;tokenExpiry=0;userEmail='';catalogs={};renderAccount();
    idbClear();
    if(t&&window.google&&google.accounts&&google.accounts.oauth2)google.accounts.oauth2.revoke(t,function(){});
    toast('Sudah keluar dari akun Google.');
  }
  function loginMessage(err){
    var m=err&&err.message;
    if(m==='closed')return 'Jendela masuk Google ditutup sebelum selesai.';
    if(m==='blocked')return 'Jendela masuk Google diblokir peramban. Izinkan pop-up untuk situs ini lalu coba lagi.';
    if(m==='denied')return 'Izin Google Drive tidak diberikan, jadi SHP kantor tidak bisa dibuka.';
    if(m==='izin-drive')return 'Sudah masuk sebagai '+(userEmail||'akun Anda')+'. Tekan tombol Google Drive sekali lagi untuk memberi izin membuka SHP kantor.';
    if(m==='akses')return 'Akun '+(userEmail||'ini')+' tidak punya akses ke SHP di Google Drive kantor. Unggah SHP dari perangkat tetap bisa.';
    if(m==='profil')return (err&&err.pesan)||'Profil akun tidak dapat dibaca. Coba lagi.';
    return 'Gagal masuk dengan Google. Periksa koneksi internet lalu coba lagi.';
  }

  /* ---------- Google Picker ---------- */
  function openPicker(){
    return loadPicker().then(function(){
      return new Promise(function(resolve){
        var P=google.picker;
        var folder=new P.DocsView(P.ViewId.DOCS).setParent(CONFIG.FOLDER_ID).setIncludeFolders(true).setMimeTypes(ZIP_MIME).setMode(P.DocsViewMode.LIST);
        if(folder.setLabel)folder.setLabel(CONFIG.FOLDER_LABEL);
        var shared=new P.DocsView(P.ViewId.DOCS).setOwnedByMe(false).setIncludeFolders(true).setMimeTypes(ZIP_MIME).setMode(P.DocsViewMode.LIST);
        if(shared.setLabel)shared.setLabel('Dibagikan dengan saya');
        var builder=new P.PickerBuilder()
          .setAppId(CONFIG.APP_ID)
          .setOAuthToken(token)
          .setDeveloperKey(CONFIG.API_KEY)
          .setLocale('id')
          .setTitle('Pilih ZIP Shapefile dari Google Drive')
          .enableFeature(P.Feature.MULTISELECT_ENABLED)
          .addView(folder)
          .addView(shared)
          .setCallback(function(data){
            var action=data[P.Response.ACTION];
            if(action===P.Action.PICKED){resolve((data[P.Response.DOCUMENTS]||[]).map(function(doc){return {id:doc[P.Document.ID],name:doc[P.Document.NAME],size:Number(doc.sizeBytes)||0};}));}
            else if(action===P.Action.CANCEL)resolve(null);
          });
        try{builder.setOrigin(window.location.protocol+'//'+window.location.host);}catch(_e){}
        builder.build().setVisible(true);
      });
    });
  }

  // Pemilih satu berkas apa saja di folder SOBAT TARU (dipakai layer Bidang Tanah untuk berkas .pmtiles).
  function pickOne(title){
    return loadPicker().then(function(){
      return new Promise(function(resolve){
        var P=google.picker;
        var folder=new P.DocsView(P.ViewId.DOCS).setParent(CONFIG.FOLDER_ID).setIncludeFolders(true).setMode(P.DocsViewMode.LIST);
        if(folder.setLabel)folder.setLabel(CONFIG.FOLDER_LABEL);
        var shared=new P.DocsView(P.ViewId.DOCS).setOwnedByMe(false).setIncludeFolders(true).setMode(P.DocsViewMode.LIST);
        if(shared.setLabel)shared.setLabel('Dibagikan dengan saya');
        var builder=new P.PickerBuilder().setAppId(CONFIG.APP_ID).setOAuthToken(token).setDeveloperKey(CONFIG.API_KEY)
          .setLocale('id').setTitle(title||'Pilih berkas dari Google Drive').addView(folder).addView(shared)
          .setCallback(function(data){
            var action=data[P.Response.ACTION];
            if(action===P.Action.PICKED){var d=(data[P.Response.DOCUMENTS]||[])[0];resolve(d?{id:d[P.Document.ID],name:d[P.Document.NAME],size:Number(d.sizeBytes)||0}:null);}
            else if(action===P.Action.CANCEL)resolve(null);
          });
        try{builder.setOrigin(window.location.protocol+'//'+window.location.host);}catch(_e){}
        builder.build().setVisible(true);
      });
    });
  }

  /* ---------- Cache ZIP di peramban (IndexedDB) ----------
   * ZIP yang sudah diunduh disimpan di perangkat. Sebelum memakai cache, versi berkas di Drive
   * diperiksa (permintaan kecil berisi metadata saja); bila berbeda, ZIP diunduh ulang.
   * Tombol "Keluar" menghapus seluruh cache. */
  var IDB_NAME='sobatDriveCache',IDB_STORE='zip',CACHE_MAX_BYTES=300*1048576;
  var idbPromise=null;
  function idb(){
    if(idbPromise)return idbPromise;
    idbPromise=new Promise(function(resolve){
      if(!window.indexedDB){resolve(null);return;}
      var req;try{req=indexedDB.open(IDB_NAME,1);}catch(_e){resolve(null);return;}
      req.onupgradeneeded=function(){req.result.createObjectStore(IDB_STORE,{keyPath:'id'});};
      req.onsuccess=function(){resolve(req.result);};
      req.onerror=function(){resolve(null);};
      req.onblocked=function(){resolve(null);};
    });
    return idbPromise;
  }
  function idbTx(mode,fn){
    return idb().then(function(db){
      if(!db)return null;
      return new Promise(function(resolve){
        try{
          var tx=db.transaction(IDB_STORE,mode),store=tx.objectStore(IDB_STORE),result=null;
          var r=fn(store);if(r)r.onsuccess=function(){result=r.result;};
          tx.oncomplete=function(){resolve(result);};tx.onerror=tx.onabort=function(){resolve(null);};
        }catch(_e){resolve(null);}
      });
    });
  }
  function idbGet(id){return idbTx('readonly',function(st){return st.get(id);});}
  function idbAll(){return idbTx('readonly',function(st){return st.getAll();}).then(function(r){return r||[];});}
  function idbClear(){return idbTx('readwrite',function(st){return st.clear();});}
  function idbPut(rec){
    return idbAll().then(function(all){
      var total=rec.buffer.byteLength,drop=[];
      all.filter(function(x){return x.id!==rec.id;}).sort(function(a,b){return b.usedAt-a.usedAt;}).forEach(function(x){
        if(total+x.buffer.byteLength>CACHE_MAX_BYTES)drop.push(x.id);else total+=x.buffer.byteLength;
      });
      return idbTx('readwrite',function(st){drop.forEach(function(id){st.delete(id);});return st.put(rec);});
    });
  }
  function driveMeta(file){
    var url='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(file.id)+'?fields=id,name,size,version,modifiedTime,md5Checksum&supportsAllDrives=true';
    return fetch(url,{headers:{Authorization:'Bearer '+token}}).then(function(resp){
      if(resp.status===401){dropToken();throw new Error('Sesi Google berakhir. Tekan tombol Google Drive lagi untuk masuk ulang.');}
      if(resp.status===403||resp.status===404)throw new Error('Akun ini tidak punya akses ke '+file.name+'. Minta admin membagikan folder SOBAT TARU ke akun Anda.');
      if(!resp.ok)throw new Error('Gagal membaca info berkas dari Google Drive (kode '+resp.status+').');
      return resp.json();
    });
  }
  function versionKey(meta){return String(meta.md5Checksum||'')+'|'+String(meta.version||'')+'|'+String(meta.modifiedTime||'');}
  // Ambil ZIP: dari cache bila versinya sama, selain itu unduh dari Drive lalu simpan ke cache.
  function getZip(file,step){
    return driveMeta(file).then(function(meta){
      var ver=versionKey(meta);
      file.size=Number(meta.size)||file.size;file.ver=ver;
      return idbGet(file.id).then(function(rec){
        if(rec&&rec.ver===ver&&rec.buffer){
          progress(step.from,'Memakai salinan tersimpan: '+file.name+' (tidak berubah di Drive)…','busy');
          rec.usedAt=Date.now();idbTx('readwrite',function(st){return st.put(rec);});
          return {buffer:rec.buffer,fromCache:true};
        }
        return download(file,step).then(function(buf){
          idbPut({id:file.id,ver:ver,name:file.name,buffer:buf,savedAt:Date.now(),usedAt:Date.now()});
          return {buffer:buf,fromCache:false};
        });
      });
    });
  }

  function dropToken(){token=null;tokenExpiry=0;if(bersama()&&window.sobatAkses.tokenBasi)window.sobatAkses.tokenBasi();}

  /* ---------- Unduh dari Drive ---------- */
  function download(file,step){
    step=step||{from:10,to:30,label:''};
    var url='https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(file.id)+'?alt=media&supportsAllDrives=true';
    return fetch(url,{headers:{Authorization:'Bearer '+token}}).then(function(resp){
      if(resp.status===401){dropToken();throw new Error('Sesi Google berakhir. Tekan tombol Google Drive lagi untuk masuk ulang.');}
      if(resp.status===403||resp.status===404)throw new Error('Akun ini tidak punya akses ke berkas tersebut. Minta admin membagikan folder SOBAT TARU ke akun Anda.');
      if(!resp.ok)throw new Error('Unduhan dari Google Drive gagal (kode '+resp.status+').');
      var total=Number(resp.headers.get('Content-Length'))||file.size||0;
      if(!resp.body||!resp.body.getReader)return resp.arrayBuffer();
      var reader=resp.body.getReader(),chunks=[],got=0;
      function pump(){
        return reader.read().then(function(r){
          if(r.done){var out=new Uint8Array(got),pos=0;chunks.forEach(function(c){out.set(c,pos);pos+=c.length;});return out.buffer;}
          chunks.push(r.value);got+=r.value.length;
          var pct=total?Math.min(1,got/total):0;
          progress(step.from+Math.round(pct*(step.to-step.from)),'Mengunduh '+step.label+file.name+': '+mb(got)+(total?' dari '+mb(total):'')+'…','busy');
          return pump();
        });
      }
      return pump();
    });
  }

  /* ---------- Baca isi ZIP (termasuk ZIP di dalam ZIP) ---------- */
  function baseName(path){return String(path).split('/').pop();}
  function stripExt(name){return String(name).replace(/\.[^.\/]+$/,'');}
  function niceLabel(path){
    return String(path).split('/').filter(Boolean).map(function(p){return stripExt(p);}).join(' › ');
  }
  function scanZip(zip,trail,depth,out){
    var groups={},nested=[];
    zip.forEach(function(path,entry){
      if(entry.dir||/(^|\/)(__MACOSX|\.)/.test(path))return;
      var m=/^(.*)\.([^.\/]+)$/.exec(path);if(!m)return;
      var ext=m[2].toLowerCase();
      if(ext==='zip'){nested.push(entry);return;}
      if(SHP_PARTS.indexOf(ext)<0)return;
      var key=m[1].toLowerCase();
      (groups[key]=groups[key]||{base:m[1],parts:{}}).parts[ext]=entry;
    });
    Object.keys(groups).forEach(function(k){
      var g=groups[k];if(!g.parts.shp)return;
      var single=Object.keys(groups).filter(function(x){return groups[x].parts.shp;}).length===1;
      var label=trail.length&&single?trail.join(' › '):trail.concat([niceLabel(g.base)]).join(' › ');
      out.push({label:label,base:baseName(g.base),parts:g.parts,missing:['shx','dbf'].filter(function(p){return !g.parts[p];}),size:g.parts.shp._data&&g.parts.shp._data.uncompressedSize||0});
    });
    if(depth>=4)return Promise.resolve(out);
    return nested.reduce(function(p,entry){
      return p.then(function(){
        return entry.async('arraybuffer').then(function(buf){return JSZip.loadAsync(buf);})
          .then(function(inner){return scanZip(inner,trail.concat([niceLabel(entry.name)]),depth+1,out);})
          .catch(function(){});
      });
    },Promise.resolve()).then(function(){return out;});
  }
  function catalog(buffer){
    return loadJsZip().then(function(){return JSZip.loadAsync(buffer);}).then(function(zip){return scanZip(zip,[],0,[]);})
      .then(function(list){
        // Buang awalan yang sama di semua label (mis. "SHP SUMBAWA BARAT › ") agar nama kecamatan langsung terbaca.
        while(list.length>1){
          var head=list[0].label.split(' › ');
          if(head.length<2)break;
          var first=head[0]+' › ';
          if(!list.every(function(d){return d.label.indexOf(first)===0&&d.label.length>first.length;}))break;
          list.forEach(function(d){d.label=d.label.slice(first.length);});
        }
        list.sort(function(a,b){return a.label.localeCompare(b.label,'id',{numeric:true});});return list;});
  }
  function buildZip(datasets){
    var out=new JSZip(),used={};
    return datasets.reduce(function(p,ds,i){
      return p.then(function(){
        var name=ds.base.replace(/[^A-Za-z0-9_-]+/g,'_').slice(0,60)||'bidang';
        if(used[name.toLowerCase()])name=name+'_'+(i+1);
        used[name.toLowerCase()]=true;
        return Promise.all(Object.keys(ds.parts).map(function(ext){
          return ds.parts[ext].async('uint8array').then(function(bytes){out.file(name+'.'+ext,bytes);});
        }));
      });
    },Promise.resolve()).then(function(){return out.generateAsync({type:'uint8array',compression:'STORE'});});
  }
  function handOver(bytes,fileName){
    var input=$('uploadFile');
    var file;
    try{file=new File([bytes],fileName,{type:'application/zip'});}catch(_e){file=new Blob([bytes],{type:'application/zip'});file.name=fileName;}
    try{var dt=new DataTransfer();dt.items.add(file);input.files=dt.files;}
    catch(_e){fail('Peramban ini belum mendukung pemuatan dari Google Drive. Gunakan Chrome atau Edge versi terbaru.');return;}
    busy(false);
    input.dispatchEvent(new Event('change',{bubbles:true}));
  }

  /* ---------- Pemilih kecamatan ---------- */
  var css=
    '.sd-drive{display:flex;flex-direction:column;gap:6px;margin-top:10px}'+
    '.sd-or{display:flex;align-items:center;gap:8px;color:#7a8a85;font-size:11px}.sd-or:before,.sd-or:after{content:"";flex:1;height:1px;background:#dbe6e2}'+
    '.sd-btn{display:flex;align-items:center;justify-content:center;gap:9px;width:100%;min-height:42px;padding:8px 12px;border:1px solid #c9d6d2;border-radius:10px;background:#fff;color:#1f2d2a;font:700 13px/1.2 Arial,sans-serif;cursor:pointer;transition:background .15s,border-color .15s}'+
    '.sd-btn:hover{background:#f2f8f6;border-color:#0f7a63}.sd-btn:disabled{opacity:.55;cursor:wait}.sd-btn svg{width:18px;height:18px;flex:none}'+
    '.sd-note{margin:0;color:#6b7b76;font-size:11.5px;line-height:1.4;text-align:center}'+
    '.sd-acct{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#55665f;font-size:11px;line-height:1.35}.sd-acct[hidden]{display:none}'+
    '.sd-status{margin:0;padding:7px 9px;border-radius:8px;font-size:11.5px;line-height:1.4;text-align:left}.sd-status[hidden]{display:none}'+
    '.sd-status.ok{background:#e7f5ef;color:#0b5c49;border-left:3px solid #0f7a63}.sd-status.no{background:#fff6e5;color:#6b4a00;border-left:3px solid #e0a800}'+
    '@keyframes sdFlash{0%,100%{transform:none}25%{transform:translateX(-4px)}75%{transform:translateX(4px)}}.sd-status.flash{animation:sdFlash .35s 2}'+
    '.sd-btn.is-locked{opacity:.55;cursor:not-allowed}.sd-btn.is-locked:hover{background:#fff;border-color:#c9d6d2}.sd-links{display:flex;gap:10px}.sd-link[hidden]{display:none}'+
    '.sd-acct b{color:#0d6655;word-break:break-all}.sd-link{border:0;background:none;color:#0f7a63;font:700 11px Arial,sans-serif;text-decoration:underline;cursor:pointer;padding:2px 0;white-space:nowrap}'+
    '.sd-shell{position:fixed;inset:0;z-index:31000;display:none;align-items:center;justify-content:center;padding:16px;background:rgba(6,30,26,.6)}.sd-shell.open{display:flex}'+
    '.sd-card{display:flex;flex-direction:column;width:min(460px,100%);max-height:86vh;border-radius:16px;background:#fff;box-shadow:0 24px 70px rgba(0,0,0,.34);font-family:Arial,sans-serif;overflow:hidden}'+
    '.sd-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:16px 18px 10px}.sd-head h2{margin:0;color:#0d4f42;font-size:16px}.sd-head p{margin:4px 0 0;color:#5f6f69;font-size:12px;line-height:1.4}'+
    '.sd-x{border:0;background:none;font-size:24px;line-height:1;color:#5f6f69;cursor:pointer;padding:0 4px}'+
    '.sd-tools{display:flex;justify-content:space-between;align-items:center;padding:0 18px 8px;font-size:12px;color:#5f6f69}'+
    '.sd-list{overflow:auto;padding:0 12px;flex:1 1 auto}.sd-item{display:flex;align-items:center;gap:10px;padding:9px 8px;border-bottom:1px solid #edf2f0;font-size:13px;color:#1f2d2a;cursor:pointer}.sd-item:last-child{border-bottom:0}'+
    '.sd-item input{width:17px;height:17px;accent-color:#0f7a63;flex:none}.sd-item small{display:block;color:#8a9893;font-size:11px}.sd-item.is-bad{opacity:.55}'+
    '.sd-foot{display:flex;gap:8px;justify-content:flex-end;padding:12px 18px 16px;border-top:1px solid #e4ece9}'+
    '.sd-go{border:0;border-radius:10px;background:#0f7a63;color:#fff;font:700 13px Arial,sans-serif;padding:10px 16px;cursor:pointer}.sd-go:disabled{opacity:.45;cursor:not-allowed}'+
    '.sd-cancel{border:1px solid #c9d6d2;border-radius:10px;background:#fff;color:#33423e;font:700 13px Arial,sans-serif;padding:10px 14px;cursor:pointer}'+
    '@media(max-width:640px){.sd-shell{align-items:flex-end;padding:0}.sd-card{width:100%;max-height:80dvh;border-radius:18px 18px 0 0}}';

  var chooser=null;
  function ensureChooser(){
    if(chooser)return chooser;
    var wrap=document.createElement('div');
    wrap.className='sd-shell';wrap.id='sdChooser';wrap.setAttribute('role','dialog');wrap.setAttribute('aria-modal','true');wrap.setAttribute('aria-labelledby','sdChooserTitle');
    wrap.innerHTML='<div class="sd-card"><div class="sd-head"><div><h2 id="sdChooserTitle">Pilih kecamatan</h2><p id="sdChooserSub"></p></div><button class="sd-x" type="button" data-sd-close aria-label="Tutup">&times;</button></div>'+
      '<div class="sd-tools"><label><input type="checkbox" id="sdAll"> Pilih semua</label><span id="sdCount"></span></div>'+
      '<div class="sd-list" id="sdList"></div>'+
      '<div class="sd-foot"><button class="sd-cancel" type="button" data-sd-close>Batal</button><button class="sd-go" type="button" id="sdGo" disabled>Muat ke peta</button></div></div>';
    document.body.appendChild(wrap);
    if(window.L&&L.DomEvent){L.DomEvent.disableClickPropagation(wrap);L.DomEvent.disableScrollPropagation(wrap);}
    chooser=wrap;
    return wrap;
  }
  function choose(datasets,sourceName){
    var wrap=ensureChooser();
    return new Promise(function(resolve){
      $('sdChooserSub').textContent=datasets.length+' Shapefile ditemukan di '+sourceName+'. Centang yang ingin dimuat; memuat banyak kecamatan sekaligus bisa butuh waktu lebih lama.';
      $('sdList').innerHTML=datasets.map(function(d,i){
        var bad=d.missing.length?' (tidak lengkap: tanpa '+d.missing.join(', ').toUpperCase()+')':'';
        return '<label class="sd-item'+(bad?' is-bad':'')+'"><input type="checkbox" value="'+i+'"'+(bad?' disabled':'')+'><span>'+esc(d.label)+'<small>'+esc(d.base)+'.shp'+(d.size?' · '+mb(d.size):'')+esc(bad)+'</small></span></label>';
      }).join('');
      var all=$('sdAll'),go=$('sdGo'),count=$('sdCount');
      function boxes(){return Array.prototype.slice.call(wrap.querySelectorAll('#sdList input:not(:disabled)'));}
      function sync(){var b=boxes(),n=b.filter(function(x){return x.checked;}).length;go.disabled=!n;all.checked=n&&n===b.length;all.indeterminate=n>0&&n<b.length;count.textContent=n?n+' dipilih':'';}
      all.checked=false;all.indeterminate=false;sync();
      function done(result){
        wrap.classList.remove('open');
        wrap.removeEventListener('change',onChange);wrap.removeEventListener('click',onClick);document.removeEventListener('keydown',onKey);
        resolve(result);
      }
      function onChange(e){if(e.target===all){boxes().forEach(function(b){b.checked=all.checked;});}sync();}
      function onClick(e){
        if(e.target===wrap||(e.target.closest&&e.target.closest('[data-sd-close]'))){done(null);return;}
        if(e.target===go&&!go.disabled){done(boxes().filter(function(b){return b.checked;}).map(function(b){return datasets[Number(b.value)];}));}
      }
      function onKey(e){if(e.key==='Escape')done(null);}
      wrap.addEventListener('change',onChange);wrap.addEventListener('click',onClick);document.addEventListener('keydown',onKey);
      wrap.classList.add('open');
      var first=wrap.querySelector('#sdList input:not(:disabled)');if(first)first.focus();
    });
  }

  /* ---------- Alur lengkap ---------- */
  function usableOf(list){return list.filter(function(d){return !d.missing.length;});}
  function catalogFor(file,buffer){
    var key=file.id+'@'+(file.ver||'');
    if(catalogs[key])return Promise.resolve(catalogs[key]);
    return catalog(buffer).then(function(list){
      var zipLabel=stripExt(file.name);
      // ZIP kecamatan yang isinya satu Shapefile: pakai nama ZIP (mis. "TALIWANG") sebagai label.
      if(list.length===1)list[0].label=zipLabel;
      list.forEach(function(d){d.file=zipLabel;});
      catalogs[key]=list;
      return list;
    });
  }
  // files: [{id,name,size}] hasil Picker. Bila beberapa ZIP dipilih, semua Shapefile-nya langsung dimuat.
  function loadFiles(files){
    var lists=[],cached=0,n=files.length;
    return loadJsZip().then(function(){
      return files.reduce(function(p,file,i){
        return p.then(function(){
          var from=8+Math.round(i*24/n),to=8+Math.round((i+1)*24/n);
          return getZip(file,{from:from,to:to,label:n>1?'('+(i+1)+'/'+n+') ':''}).then(function(got){
            if(got.fromCache)cached++;
            progress(to,'Membaca isi '+file.name+'…','busy');
            return catalogFor(file,got.buffer).then(function(list){
              if(!list.length)throw new Error('Tidak ada Shapefile (.shp) di dalam '+file.name+'.');
              lists.push({file:file,list:list});
            });
          });
        });
      },Promise.resolve());
    }).then(function(){
      if(n===1)return pick(lists[0].list,lists[0].file.name,cached);
      var all=[],bad=[];
      lists.forEach(function(x){
        var ok=usableOf(x.list);if(!ok.length)bad.push(x.file.name);
        ok.forEach(function(d){if(x.list.length>1)d.label=d.file+' › '+d.label;all.push(d);});
      });
      if(!all.length)throw new Error('Shapefile di ZIP terpilih tidak lengkap (SHP, SHX dan DBF wajib ada).');
      if(bad.length)toast('Dilewati karena tidak lengkap: '+bad.join(', '));
      return loadDatasets(all,cached);
    });
  }
  function loadFromBuffer(buffer,name,fileId){
    progress(32,'Membaca isi ZIP '+name+'…','busy');
    return catalogFor({id:fileId,name:name},buffer).then(function(list){
      if(!list.length)throw new Error('Tidak ada Shapefile (.shp) di dalam '+name+'.');
      return pick(list,name,0);
    });
  }
  function pick(list,name,cached){
    var usable=usableOf(list);
    if(!usable.length)throw new Error('Shapefile di '+name+' tidak lengkap (SHP, SHX dan DBF wajib ada).');
    var chosen=usable.length===1?Promise.resolve(usable):(busy(false),progress(34,'Pilih kecamatan yang ingin dimuat…','busy'),choose(list,name));
    return chosen.then(function(sel){
      if(!sel||!sel.length){progress(0,'Pemuatan dari Google Drive dibatalkan.','error');return;}
      return loadDatasets(sel,cached);
    });
  }
  function loadDatasets(sel,cached){
    busy(true);
    progress(36,'Menyiapkan '+sel.length+' Shapefile'+(cached?' ('+cached+' dari salinan tersimpan)':'')+'…','busy');
    return buildZip(sel).then(function(bytes){
      var label=sel.length===1?sel[0].label:(sel.length+' kecamatan');
      var fileName=('Drive - '+label).replace(/[\\\/:*?"<>|›]+/g,'-').replace(/\s+/g,' ').slice(0,120)+'.zip';
      handOver(bytes,fileName);
    });
  }
  function start(){
    var btn=$('sdDriveBtn');
    if(btn)btn.disabled=true;
    var hadToken=!!token;
    getToken().then(function(){
      if(!bersama()&&(!hadToken||!userEmail))fetchEmail();
      return openPicker();
    }).then(function(files){
      if(btn)btn.disabled=false;
      if(!files||!files.length)return;
      var notZip=files.filter(function(f){return !/\.zip$/i.test(f.name||'');});
      if(notZip.length){fail('Bukan ZIP: '+notZip.map(function(f){return f.name;}).join(', ')+'. Pilih ZIP Shapefile.');return;}
      var box=$('uploadBox');if(box)box.classList.add('open','is-processing','upload-result-visible');
      progress(6,'Memeriksa '+files.length+' berkas di Google Drive…','busy');
      return loadFiles(files);
    }).catch(function(err){
      if(btn)btn.disabled=false;
      var m=err&&err.message;
      // Tanpa akses: pesannya sudah tampil di kotak status di bawah tombol, tidak perlu diulang di bilah proses.
      if(m==='akses'&&bersama()){renderAccount();sorot();return;}
      if(m==='izin-drive'&&bersama()){var a=window.sobatAkses.akunDrive();if(a)userEmail=a.email;renderAccount();busy(false);toast(loginMessage(err));sorot();return;}
      if(m==='akses'||m==='izin-drive'||m==='profil'){renderAccount();fail(loginMessage(err));return;}
      if(m==='closed'||m==='blocked'||m==='denied'||m==='gagal'||m==='gis'){fail(window.sobatAkses&&window.sobatAkses.pesanMasuk&&m==='gis'?window.sobatAkses.pesanMasuk(err):loginMessage(err));return;}
      fail(m||'Gagal memuat dari Google Drive.');
    });
  }

  /* ---------- Tombol di kotak unggah ---------- */
  var G_ICON='<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg>';
  function renderAccount(){
    var row=$('sdAcct');if(!row)return;
    var who=$('sdWho'),note=$('sdNote'),stat=$('sdStatus'),btn=$('sdDriveBtn'),ganti=$('sdSwitch');
    if(bersama()){
      var a=window.sobatAkses.akunDrive();
      row.hidden=!a;if(ganti)ganti.hidden=!a;
      if(note)note.hidden=!!a;
      if(a&&who)who.innerHTML='Masuk sebagai <b>'+esc(a.email)+'</b>';
      if(stat){
        stat.className='sd-status';
        if(a&&a.drive===true){stat.hidden=false;stat.classList.add('ok');stat.textContent='Akun ini punya akses SHP di Google Drive kantor.';}
        else if(a&&a.drive===false){stat.hidden=false;stat.classList.add('no');stat.textContent='Akun ini tidak punya akses SHP di Google Drive kantor. Unggah SHP dari perangkat tetap bisa.';}
        else stat.hidden=true;
      }
      if(btn){
        var tolak=!!(a&&a.drive===false);
        btn.classList.toggle('is-locked',tolak);btn.setAttribute('aria-disabled',tolak?'true':'false');
        var lbl=btn.querySelector('span');if(lbl)lbl.textContent=a?'Ambil SHP dari Google Drive kantor':'Masuk & ambil SHP dari Google Drive kantor';
      }
      return;
    }
    row.hidden=!token;if(ganti)ganti.hidden=true;if(stat)stat.hidden=true;
    if(who)who.innerHTML=userEmail?'Masuk sebagai <b>'+esc(userEmail)+'</b>':'Sudah masuk dengan Google';
  }
  function sorot(){var st=$('sdStatus');if(!st||st.hidden)return;st.classList.remove('flash');void st.offsetWidth;st.classList.add('flash');}
  function toast(text){
    var t=$('sobatToolToast');
    if(t){t.textContent=text;t.classList.add('show');clearTimeout(toast._t);toast._t=setTimeout(function(){t.classList.remove('show');},2600);}
  }
  function mount(){
    var drop=$('uploadDrop'),box=$('uploadBox');
    if(!drop||!box||$('sdDriveBtn'))return;
    var style=document.createElement('style');style.id='drive-shp-style';style.textContent=css;document.head.appendChild(style);
    var wrap=document.createElement('div');
    wrap.className='sd-drive';
    wrap.innerHTML='<div class="sd-or">atau</div>'+
      '<button id="sdDriveBtn" class="sd-btn" type="button" title="Masuk dengan akun Google yang terdaftar, lalu pilih ZIP Shapefile dari folder SOBAT TARU">'+G_ICON+'<span>Ambil SHP dari Google Drive kantor</span></button>'+
      '<p id="sdNote" class="sd-note">Khusus akun Gmail yang terdaftar.</p>'+
      '<p id="sdStatus" class="sd-status" role="status" aria-live="polite" hidden></p>'+
      '<div id="sdAcct" class="sd-acct" hidden><span id="sdWho"></span><span class="sd-links"><button id="sdSwitch" class="sd-link" type="button" hidden>Ganti akun</button><button id="sdLogout" class="sd-link" type="button">Keluar</button></span></div>';
    drop.parentNode.insertBefore(wrap,drop.nextSibling);
    $('sdDriveBtn').addEventListener('click',function(e){
      e.preventDefault();e.stopPropagation();if(box.classList.contains('is-processing'))return;
      if(this.classList.contains('is-locked')){sorot();return;}
      start();
    });
    $('sdLogout').addEventListener('click',function(e){e.preventDefault();e.stopPropagation();signOut();});
    $('sdSwitch').addEventListener('click',function(e){
      e.preventDefault();e.stopPropagation();if(!bersama())return;
      var A=window.sobatAkses;A.keluar();
      A.masukGoogle(true).then(function(){renderAccount();var a=A.akunDrive();if(a&&a.drive!==false)toast('Masuk sebagai '+a.email+'.');})
        .catch(function(err){renderAccount();if(err&&err.message!=='closed')fail(loginMessage(err));});
    });
    // Akun dari login profil cetak: tampilkan status akses SHP Drive tanpa perlu menekan tombol.
    document.addEventListener('sobat:akses',renderAccount);
    // Keluar dari akun (di mana pun) menghapus salinan ZIP Drive di perangkat.
    document.addEventListener('sobat:keluar',function(){token=null;tokenExpiry=0;userEmail='';catalogs={};idbClear();renderAccount();});
    renderAccount();
    wrap.addEventListener('mouseenter',preload);wrap.addEventListener('touchstart',preload,{passive:true});
    new MutationObserver(function(){if(box.classList.contains('open'))preload();}).observe(box,{attributes:true,attributeFilter:['class']});
    if(box.classList.contains('open'))preload();
  }

  window.sobatDrive={config:CONFIG,start:start,signOut:signOut,
    // Dipakai layer Bidang Tanah (js/bidang-tanah.js): token Google yang sama, tanpa masuk dua kali.
    getToken:function(){var had=!!token;return getToken().then(function(t){if(!bersama()&&(!had||!userEmail))fetchEmail();return t;});},
    hasToken:function(){if(bersama()){var a=window.sobatAkses.akunDrive();return !!(a&&a.izinDrive&&a.drive!==false);}return !!(token&&Date.now()<tokenExpiry-60000);},
    dropToken:dropToken,
    pickOne:function(title){return getToken().then(function(){return pickOne(title);});},
    preload:preload,
    loginMessage:loginMessage,
    // Untuk pengujian lokal tanpa Google: muat ArrayBuffer ZIP seolah-olah dari Drive.
    _loadFiles:function(files){var box=$('uploadBox');if(box)box.classList.add('open','is-processing','upload-result-visible');return loadFiles(files).catch(function(err){fail(err&&err.message||'Gagal');});},
    _setToken:function(t){token=t;tokenExpiry=Date.now()+3600000;},
    _clearCache:idbClear,
    _loadBuffer:function(buffer,name){var box=$('uploadBox');if(box)box.classList.add('open','is-processing','upload-result-visible');return loadJsZip().then(function(){return loadFromBuffer(buffer,name||'uji.zip','__lokal__');}).catch(function(err){fail(err&&err.message||'Gagal');});}
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount);else mount();
})();
