/* Motor independiente: gramos y tiempos corresponden a toda la corrida. */
function calculateQuote(job, profile, channel) {
  if(!job || !profile || !channel || !Array.isArray(job.rows) || job.rows.length>40 || job.rows.some(r=>!r||typeof r!=='object'))return {ok:false,errors:['La cotización está incompleta o dañada. Revisa sus datos.']};
  const errors = [];
  const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (!Number.isSafeInteger(job.quantity) || job.quantity < 1) errors.push('Indica al menos una pieza buena.');
  if (!Number.isInteger(job.hours) || !valid(job.hours) || !Number.isInteger(job.minutes) || !valid(job.minutes) || job.minutes > 59) errors.push('Revisa el tiempo: horas enteras y minutos de 0 a 59.');
  if (!job.rows.length || job.rows.some(r => !valid(r.grams)) || !(job.rows.reduce((s,r) => s + r.grams, 0) > 0)) errors.push('Indica los gramos totales de la corrida.');
  if (job.rows.some(r => Array.isArray(r.details) && r.details.some(n=>!valid(n)))) errors.push('El desglose de material debe contener gramos mayores o iguales a cero.');
  const costKeys = ['machine','power','electricity','laborRate','risk','pack'];
  costKeys.forEach(k => { if (!valid(profile[k])) errors.push('Falta configurar ' + ({machine:'máquina por hora',power:'consumo de la máquina',electricity:'electricidad',laborRate:'mano de obra',risk:'reserva de fallas',pack:'empaque por pieza'})[k] + '.'); });
  ['laborMinutes','shipping','other','margin'].forEach(k => {if(!valid(job[k])) errors.push('Revisa ' + ({laborMinutes:'los minutos de trabajo manual',shipping:'el envío',other:'los otros gastos',margin:'el margen'})[k] + '.');});
  job.rows.forEach(r => {if (valid(r.grams) && r.grams > 0 && (!valid(r.cost) || r.cost <= 0)) errors.push('Falta el costo por kg de ' + r.name + '.');});
  if (!valid(channel.percent) || !valid(channel.fixed)) errors.push('Confirma la comisión porcentual y la cuota fija del canal.');
  if (valid(job.margin) && valid(channel.percent) && job.margin + channel.percent >= 100) errors.push('Margen y comisión juntos deben ser menores a 100 %.');
  if (valid(profile.risk) && profile.risk >= 100) errors.push('La reserva de fallas debe ser menor a 100 %.');
  if (![0,1,5,10].includes(job.round)) errors.push('Selecciona un redondeo válido.');
  if (job.manual !== null && (!valid(job.manual) || job.manual <= 0)) errors.push('El precio manual debe ser mayor que cero.');
  if (errors.length) return {ok:false,errors:[...new Set(errors)]};
  const material = job.rows.reduce((s,r) => s + (r.grams === 0 ? 0 : r.grams * r.cost / 1000), 0);
  const time = job.hours + job.minutes / 60;
  const machine = time * profile.machine;
  const electricity = time * profile.power * profile.electricity;
  const labor = job.laborMinutes / 60 * profile.laborRate;
  const reserve = (material + machine + electricity + labor) * profile.risk / 100;
  const packaging = job.quantity * profile.pack;
  const totalCost = material + machine + electricity + labor + reserve + packaging + job.shipping + job.other + channel.fixed;
  const unitCost = totalCost / job.quantity;
  const raw = unitCost / (1 - (job.margin + channel.percent) / 100);
  const roundUp = (n,step) => Math.ceil((n - Number.EPSILON * Math.max(1,n) * 4) / step) * step;
  const suggested = roundUp(raw, job.round || 0.01);
  const price = job.manual === null ? suggested : job.manual;
  const contribution = price * (1 - channel.percent / 100) - unitCost;
  const values = [totalCost,unitCost,raw,suggested,price,contribution,price*job.quantity];
  if (values.some(n=>!Number.isFinite(n)) || price<=0) return {ok:false,errors:['El cálculo excede el rango permitido. Revisa cantidades y costos.']};
  return {ok:true,price,suggested,raw,unitCost,totalCost,contribution,actualMargin:contribution/price*100,total:price*job.quantity,breakEven:unitCost/(1-channel.percent/100),grams:job.rows.reduce((s,r)=>s+r.grams,0),parts:{material,machine,electricity,labor,reserve,packaging,shipping:job.shipping,other:job.other,fixed:channel.fixed},channel};
}
if(typeof module !== 'undefined') module.exports = {calculateQuote};
