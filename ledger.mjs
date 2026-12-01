export function parseAmount(raw) {
  const match = /^([0-9]{1,8})(?:\.([0-9]{1,2}))?$/.exec(String(raw).trim());
  const p = match ? +match[1] * 100 + Number((match[2] ?? '').padEnd(2,'0')) : 0;
  if (p <= 0) throw new Error('Enter a positive amount with up to two decimal places.');
  return p;
}

export function splitAmount(amount, participants) {
  const sorted = [...new Set(participants)].sort();
  if (!sorted.length || !Number.isSafeInteger(amount) || amount < 1) throw new Error('Select at least one member and enter a positive amount.');
  return sorted.map((person,index) => [person,Math.floor(amount / sorted.length) + Number(index < amount % sorted.length)]);
}

export function ledger(group, month) {
  const expenses = group.expenses.filter(row => row.date.slice(0,7) === month);
  const settlements = group.settlements.filter(row => row.month === month);
  const balances = new Map(group.members.map(person => [person.id,0]));
  const add = (id, amount) => {
    if (!balances.has(id)) throw new Error('This person is not a member of the group.');
    balances.set(id,balances.get(id) + amount);
  };
  for (const e of expenses) {
    add(e.payer,e.amount);
    for (const [id,share] of splitAmount(e.amount,e.participants)) add(id,-share);
  }
  for (const s of settlements) if (s.status === 'confirmed') {
    add(s.from,s.amount);
    add(s.to,-s.amount);
  }
  return {expenses,settlements,balances,spending:expenses.reduce((total,e) => total + e.amount,0)};
}

export function respond(payment, actor, decision) {
  if (payment.to !== actor || payment.status !== 'pending' || !['confirmed','declined'].includes(decision)) throw new Error('Only the recipient can respond to a pending payment.');
  return {...payment,status:decision};
}
