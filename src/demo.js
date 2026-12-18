// Só para testar a interface em localhost com ?demo (nunca roda no site publicado).
const P = [
  ['camiseta-preta-basica', 'Camiseta preta básica', 'Camiseta', ['Casual', 'Trabalho'], true],
  ['camiseta-preta-classica', 'Camiseta preta clássica', 'Camiseta', ['Casual'], false],
  ['camiseta-cinza', 'Camiseta cinza', 'Camiseta', [], false],
  ['calca-jeans-preta-larga', 'Calça jeans preta larga', 'Calça', ['Casual', 'Festa'], false],
  ['bermuda-jeans-cinza', 'Bermuda jeans cinza', 'Bermuda', ['Casual'], false, 'Calor'],
  ['calca-jeans-clara-baggy', 'Calça jeans clara baggy', 'Calça', [], false],
  ['tenis-branco', 'Tênis branco', 'Tênis', [], true],
  ['tenis-cinza', 'Tênis cinza', 'Tênis', ['Esporte'], false],
  ['relogio-prata', 'Relógio prata', 'Relógio', [], false],
];
const KIND = { Camiseta: 'cima', 'Calça': 'baixo', Bermuda: 'baixo', 'Tênis': 'pes', 'Relógio': 'acess' };
const toData = async u => { const b = await (await fetch(u)).blob(); return new Promise(r => { const f = new FileReader; f.onload = () => r(f.result); f.readAsDataURL(b) }) };
// ?demo=pouco começa com poucas peças, para ver o guia de quem acabou de entrar
export async function seed(api) {
  const ids = {}, few = new URLSearchParams(location.search).get('demo') === 'pouco';
  if (few) { for (const i of [6, 3, 0]) { const [f, name, category] = P[i]; await api.insert('pieces', { name, category, kind: KIND[category], img: await toData(`/demo/${f}.png`) }) } return }
  for (const [f, name, category, occasions, favorite, clim] of P.slice().reverse())
    ids[f] = (await api.insert('pieces', { name, category, kind: KIND[category], occasions, favorite, clim: clim || 'Qualquer', img: await toData(`/demo/${f}.png`) })).id;
  const items = { cima: ids['camiseta-preta-basica'], baixo: ids['calca-jeans-preta-larga'], pes: ids['tenis-branco'] };
  const look = await api.insert('looks', { name: 'Preto total', occasion: 'Festa', favorite: true, items });
  await api.insert('looks', { name: 'Verão', occasion: 'Casual', items: { cima: ids['camiseta-cinza'], baixo: ids['bermuda-jeans-cinza'], pes: ids['tenis-cinza'], acess: ids['relogio-prata'] } });
  const d = new Date(); d.setDate(d.getDate() - 1); const y = d.toISOString().slice(0, 10);
  await api.insert('wears', { day: y, items, look_id: look.id });
}
