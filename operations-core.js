/* Reglas compartidas por el navegador y Apps Script. Sin dependencias. */
const Ops3D = (() => {
 'use strict';
 const brands={pink:'PinkMatter',soltech:'Soltech',yossd:'Yossd'};
 const kinds={purchase:'Compra',expense:'Gasto',production:'Producción',sale:'Venta',void:'Anulación'};
 const day = value => {if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;};
 const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Hermosillo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function week(date){if(!day(date))throw Error('Fecha inválida.');const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));const start=d.toISOString().slice(0,10);d.setUTCDate(d.getUTCDate()+6);return {start,end:d.toISOString().slice(0,10)};}
 const moneyMinor=text=>{const s=String(text).trim();if(!/^\d{1,10}(?:[.,]\d{1,2})?$/.test(s))return null;const [whole,dec='']=s.replace(',','.').split('.');return Number(whole)*100+Number(dec.padEnd(2,'0'));};
 const gramsMinor=value=>{const n=moneyMinor(value);return n!==null&&n<=1000000000?n:null;};
 function materialTotal(materials){if(!Array.isArray(materials)||!materials.length||materials.length>20)return null;let total=0;for(const m of materials){if(!m||typeof m.name!=='string'||!m.name.trim()||m.name.length>100||typeof m.grams!=='number')return null;const n=gramsMinor(m.grams);if(n===null||n<=0)return null;total+=n;}return total<=1000000000?total/100:null;}
 const materialText=r=>Array.isArray(r.materials)?r.materials.map(m=>m.name+': '+m.grams+' g').join(' · '):'';
 function validate(r,legacy=false){
  const errors=[];if(!r||typeof r!=='object')return ['Registro inválido.'];
  if(!/^(?:[a-zA-Z0-9-]{12,80}|C3D-\d{4})$/.test(r.id||''))errors.push('Identificador inválido.');
  if(!brands[r.brand]||!kinds[r.kind])errors.push('Marca o tipo inválido.');
  if(!(legacy&&r.date===null)&&!day(r.date))errors.push('Indica una fecha válida.');
  if(typeof r.description!=='string'||!r.description.trim()||r.description.length>160)errors.push('Escribe qué se compró, gastó, produjo o vendió (hasta 160 caracteres).');
  if(typeof r.operator!=='string'||!r.operator.trim()||r.operator.length>60)errors.push('Falta quien registra.');
  if(typeof r.createdAt!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(r.createdAt)||!Number.isFinite(Date.parse(r.createdAt)))errors.push('Fecha de creación inválida.');
  if(typeof r.source!=='string'||r.source.length>120||typeof r.ref!=='string'||r.ref.length>80)errors.push('Origen o referencia inválidos.');
  if(['purchase','expense','sale'].includes(r.kind)){
   if(!Number.isSafeInteger(r.amountMinor)||r.amountMinor<=0||r.amountMinor>999999999999)errors.push('Escribe un importe total mayor que cero, con hasta dos decimales.');
   if(!['MXN','USD'].includes(r.currency))errors.push('Elige MXN o USD.');
   if(!['paid','unpaid','unknown'].includes(r.payment))errors.push('Confirma si ya se pagó o cobró.');
  }
  if(r.kind==='production'){
   for(const k of ['units','failed','printMinutes','laborMinutes'])if(!Number.isSafeInteger(r[k])||r[k]<0||r[k]>1000000)errors.push('Revisa piezas y minutos: deben ser enteros mayores o iguales a cero.');
   if(!r.units&&!r.failed)errors.push('Indica piezas buenas o fallidas.');
   if(typeof r.printer!=='string'||!r.printer.trim()||r.printer.length>100)errors.push('Elige la impresora utilizada.');
  }
  if(r.grams!==null&&(typeof r.grams!=='number'||!Number.isFinite(r.grams)||r.grams<0||r.grams>10000000))errors.push('Revisa los gramos consumidos.');
  if(Object.prototype.hasOwnProperty.call(r,'materials')){const total=materialTotal(r.materials);if(r.kind!=='production'||total===null)errors.push('Revisa el desglose: hasta 20 materiales, con nombre y gramos mayores que cero (máximo dos decimales).');else if(r.grams!==total)errors.push('El total de gramos debe coincidir con la suma de materiales.');}
  for(const [key,limit] of [['note',1000],['category',80],['channel',80],['receiptUrl',500]])if(typeof r[key]!=='string'||r[key].length>limit)errors.push('Revisa los detalles del registro.');
  if(r.receiptUrl&&!/^https:\/\/[^\s]+$/i.test(r.receiptUrl))errors.push('El comprobante debe ser un enlace https válido.');
  if(r.kind==='void'&&(!r.ref||!r.note.trim()))errors.push('Indica el registro y el motivo de anulación.');
  return [...new Set(errors)];
 }
 function active(records){const voided=new Set(records.filter(r=>r.kind==='void').map(r=>r.ref));return records.filter(r=>r.kind!=='void'&&!voided.has(r.id));}
 function summary(records){const result={MXN:{paidIn:0,paidOut:0,pendingIn:0,pendingOut:0,unknown:0},USD:{paidIn:0,paidOut:0,pendingIn:0,pendingOut:0,unknown:0},units:0,failed:0,printMinutes:0,laborMinutes:0};
  for(const r of records){if(r.kind==='production'){result.units+=r.units;result.failed+=r.failed;result.printMinutes+=r.printMinutes;result.laborMinutes+=r.laborMinutes;continue;}const c=result[r.currency];if(!c)continue;if(r.payment==='unknown'){c.unknown+=r.amountMinor;continue;}const key=(r.payment==='paid'?'paid':'pending')+(r.kind==='sale'?'In':'Out');c[key]+=r.amountMinor;}
  return result;
 }
 const csvCell=value=>{let s=String(value??'');if(/^[\s]*[=+\-@]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 const headers=['ID','Tipo','Marca','Responsable','Fecha','Descripción','Importe total','Moneda','Pago','Piezas buenas','Fallidas','Impresión minutos','Trabajo manual minutos','Material gramos','Impresora','Categoría','Canal','Nota','Comprobante','Registro anulado','Creado','Origen','Materiales por color'];
 function csv(records){return '\uFEFF'+[headers,...records.map(r=>[r.id,kinds[r.kind],brands[r.brand],r.operator,r.date,r.description,r.amountMinor===null?'':(r.amountMinor/100).toFixed(2),r.currency,{paid:'Pagado / cobrado',unpaid:'Por pagar / cobrar',unknown:'Sin confirmar',none:'No aplica'}[r.payment],r.units,r.failed,r.printMinutes,r.laborMinutes,r.grams,r.printer,r.category,r.channel,r.note,r.receiptUrl,r.ref,r.createdAt,r.source,materialText(r)])].map(row=>row.map(csvCell).join(',')).join('\r\n');}
 function canonical(value){if(Array.isArray(value))return value.map(canonical);if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));return value;}
 function sameRecord(a,b){return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));}
 function merge(a,b){const result=new Map(a.map(r=>[r.id,r]));for(const r of b){const prior=result.get(r.id);if(prior&&!sameRecord(prior,r))throw Error('Hay dos registros distintos con el mismo ID. No se importó el archivo.');result.set(r.id,r);}return [...result.values()];}
 return {brands,kinds,day,today,week,moneyMinor,gramsMinor,materialTotal,materialText,validate,active,summary,csv,merge,sameRecord};
})();
if(typeof module!=='undefined')module.exports=Ops3D;
