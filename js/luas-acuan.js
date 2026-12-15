/*
 * SOBAT TARU — luas atribut (LUASTERTUL & LUASPETA) dan pilihan acuan luas.
 * - Luas geometri SOBAT TARU dihitung di TM-3 (lihat tm3Area di index.html), sama dengan cara BPN menghitung LUASPETA.
 * - Bila SHP memuat luas tertulis (LUASTERTUL) yang berbeda dari luas peta, Peta Analisis dan Peta Telaah Spasial
 *   memberi pilihan acuan luas. Memilih "luas tertulis" menskalakan semua luas keluaran (bidang, kavling, irisan)
 *   secara proporsional dengan faktor luas tertulis / luas peta hitungan, sehingga totalnya sama dengan luas tertulis.
 */
(function(){
  'use strict';
  var KEYS={tertulis:['LUASTERTUL','LUASTERTULIS','LUAS_TERTULIS','LUASSERTIPIKAT','LUASSERTIFIKAT'],peta:['LUASPETA','LUAS_PETA']};
  function norm(k){return String(k).toUpperCase().replace(/[^A-Z0-9]/g,'');}
  function toNum(v){
    if(typeof v==='number')return isFinite(v)&&v>0?v:0;
    var t=String(v==null?'':v).trim().replace(/\s/g,'');if(!t)return 0;
    if(t.indexOf(',')>=0&&t.indexOf('.')>=0)t=t.replace(/\./g,'').replace(',','.');else if(t.indexOf(',')>=0)t=t.replace(',','.');
    var n=Number(t);return isFinite(n)&&n>0?n:0;
  }
  function pick(props,names){
    var wanted=names.map(norm),key=Object.keys(props||{}).filter(function(k){return wanted.indexOf(norm(k))>=0;})[0];
    return key?toNum(props[key]):0;
  }
  function list(input){
    if(!input)return [];
    if(Array.isArray(input))return input.reduce(function(a,x){return a.concat(list(x));},[]);
    if(input.type==='FeatureCollection')return input.features||[];
    return [input];
  }
  // Jumlah LUASTERTUL dan LUASPETA. Bagian-bagian dari satu fitur (atribut sama persis) dihitung sekali.
  function attr(input){
    var seen={},out={tertulis:0,peta:0,count:0,complete:true};
    list(input).forEach(function(f){
      var p=f&&f.properties||{},clean={};
      Object.keys(p).forEach(function(k){if(!/^__/.test(k))clean[k]=p[k];});
      var sig=JSON.stringify(clean);if(seen[sig])return;seen[sig]=true;
      var t=pick(p,KEYS.tertulis),m=pick(p,KEYS.peta);
      if(!t&&!m)return;
      out.count++;out.tertulis+=t;out.peta+=m;if(!t)out.complete=false;
    });
    return out;
  }
  function num(v){return Math.round(Number(v)||0).toLocaleString('id-ID');}
  function differs(a,b){return a>0&&b>0&&Math.round(a)!==Math.round(b);}
  // Faktor skala untuk acuan terpilih. geom = luas peta hitungan SOBAT TARU (TM-3).
  function factor(info,geom,choice){
    if(choice!=='tertulis'||!info||!info.tertulis||!info.complete||!(geom>0))return 1;
    return info.tertulis/geom;
  }
  // Salinan model analisis (mesin sobat-ux) dengan semua luas dikali faktor.
  function scaleModel(model,f){
    if(!model||f===1)return model;
    var m=Object.assign({},model);
    if(typeof m.total==='number')m.total=m.total*f;
    m.results=(model.results||[]).map(function(r){
      var c=Object.assign({},r);
      if(typeof c.area==='number')c.area=c.area*f;
      c.categories=(r.categories||[]).map(function(x){var y=Object.assign({},x);if(typeof y.area==='number')y.area=y.area*f;return y;});
      return c;
    });
    if(model.places)m.places=model.places.map(function(x){var y=Object.assign({},x);if(typeof y.area==='number')y.area=y.area*f;return y;});
    return m;
  }
  // Kotak pilihan acuan luas. Kosong bila bidang tidak punya LUASTERTUL atau sama dengan luas peta.
  function choiceHtml(name,info,geom,choice){
    if(!info||!info.tertulis||!info.complete||!differs(info.tertulis,geom))return '';
    var diff=info.tertulis-geom,peta=info.peta?' • LUASPETA atribut '+num(info.peta)+' m²':'';
    function opt(v,title,sub){return '<label class="la-opt'+(choice===v?' on':'')+'"><input type="radio" name="'+name+'" value="'+v+'"'+(choice===v?' checked':'')+'><span><b>'+title+'</b><small>'+sub+'</small></span></label>';}
    return '<div class="la-box"><div class="la-head"><i class="fas fa-ruler-combined" aria-hidden="true"></i><b>Luas tertulis dan luas peta berbeda '+(diff>0?'+':'−')+num(Math.abs(diff))+' m²</b></div>'+
      '<p>Pilih luas yang dipakai untuk semua angka luas di cetakan (bidang, kavling, dan irisan).</p>'+
      opt('peta','Luas peta: '+num(geom)+' m²','Hitungan SOBAT TARU (TM-3)'+peta)+
      opt('tertulis','Luas tertulis: '+num(info.tertulis)+' m²','LUASTERTUL (sertipikat). Luas irisan disesuaikan proporsional ×'+(info.tertulis/geom).toLocaleString('id-ID',{maximumFractionDigits:5}))+
      '</div>';
  }
  var css='.la-box{border:1px solid #f0c36d;background:#fff8e6;border-radius:9px;padding:9px 10px;margin:0 0 10px;font-size:12.5px;color:#4a3a12}'+
    '.la-head{display:flex;gap:7px;align-items:center;margin-bottom:3px}.la-head i{color:#c98a00}.la-box p{margin:0 0 7px;line-height:1.4}'+
    '.la-box .la-opt{display:flex;flex-direction:row;gap:8px;align-items:flex-start;text-align:left;font-size:12.5px;padding:6px 8px;border:1px solid #e6d3a3;border-radius:7px;background:#fff;margin-top:5px;cursor:pointer}'+
    '.st-field-table th small{display:block;font-size:11px;font-weight:400}.st-luas-diff{display:block;font-size:11px;color:#9a6a00}'+
    '.la-box .la-opt.on{border-color:#0d6655;background:#eef8f5}.la-box .la-opt input{width:auto;min-width:0;height:auto;flex:0 0 auto;margin:2px 0 0;padding:0;box-shadow:none}.la-box .la-opt span{display:flex;flex-direction:column;text-align:left;font-weight:400;color:#24302e}.la-box .la-opt b{font-weight:700}.la-opt small{color:#5d6b68;font-size:11.5px;margin-top:1px}';
  try{var s=document.createElement('style');s.textContent=css;document.head.appendChild(s);}catch(_e){}
  window.sobatLuas={attr:attr,factor:factor,scaleModel:scaleModel,choiceHtml:choiceHtml,differs:differs,toNum:toNum};
})();
