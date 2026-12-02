export const recentExpenseLimit = 8;
export const historyPageSize = 25;

export function newestExpenses(rows) {
  // The ledger returns each month oldest-first, including its same-day entries.
  return [...rows].reverse().sort((a,b) => b.date.localeCompare(a.date));
}

export function statementMonths(count, today = new Date()) {
  if (![1,6,12].includes(count)) throw new Error('Choose a statement period.');
  return Array.from({length:count},(_,i)=>{
    const date=new Date(today.getFullYear(),today.getMonth()-count+i,1);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
  });
}

export async function readExpenseHistory(months, readMonth) {
  const entries = [];
  for (let i=0; i<months.length; i+=3) {
    const batch = await Promise.all(months.slice(i,i+3).map(readMonth));
    for (const rows of batch) for (const row of rows) entries.push(row);
  }
  return newestExpenses(entries);
}

function csvCell(value) {
  const text = String(value ?? '');
  // Spreadsheet apps must treat user-written titles and names as data.
  const safe = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? "'"+text : text;
  return '"'+safe.replaceAll('"','""')+'"';
}

export function expenseStatement(rows, groupName, memberLabel) {
  const header = ['Group','Date','Expense','Category','Paid by','Shared with','Amount (PKR)'];
  const lines = [header.map(csvCell).join(',')];
  for (const e of rows) {
    const fields = [groupName,e.date,e.title,e.category,memberLabel(e.payer),e.participants.map(memberLabel).join('; ')];
    lines.push(fields.map(csvCell).concat((e.amount/100).toFixed(2)).join(','));
  }
  return '\uFEFF'+lines.join('\r\n')+'\r\n';
}

export function statementFilename(groupName, keys, format='csv') {
  const name = groupName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,50);
  const period = keys.length === 1 ? keys[0] : keys[0]+'_to_'+keys.at(-1);
  return `splitgrove-${name || 'group'}-expenses-${period}.${format==='pdf'?'pdf':'csv'}`;
}
