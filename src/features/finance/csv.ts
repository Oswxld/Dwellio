type Cell = string | number | null | undefined

// Preserve numeric negatives while preventing user-provided text from being
// interpreted as a spreadsheet formula. Escape quotes and multiline fields.
function cell(value:Cell){
 if(typeof value==='number'){
  if(!Number.isFinite(value))throw Error('Invalid report amount')
  return value.toFixed(2)
 }
 const text=String(value??'')
 const safe=/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text)?"'"+text:text
 return '"'+safe.replaceAll('"','""')+'"'
}

export function csv(rows:Cell[][]){
 return '\uFEFF'+rows.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n'
}
export function downloadCsv(name:string,rows:Cell[][]){
 const url=URL.createObjectURL(new Blob([csv(rows)],{type:'text/csv;charset=utf-8'}))
 const a=document.createElement('a')
 a.href=url
 a.download=name+'.csv'
 document.body.appendChild(a)
 a.click()
 a.remove()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}
