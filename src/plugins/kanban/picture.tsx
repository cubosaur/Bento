import { Bar, Dot, Line, Ring, times, type Ink } from '../../components/PagePicture';

/* The drawings of the board, 160 x 100: its page (the picture of the plugin), and its three looks for the
 * tips of the setting. */

/** A card: its label at the left, its title, and what is in it. */
const Card = ({ x, y, w, h = 13, c = 'edge', t = 0.6, more }: { x: number; y: number; w: number; h?: number; c?: Ink; t?: number; more?: boolean }) => (
  <>
    <Bar x={x} y={y} w={w} h={h} r={3} c="ground" />
    <Bar x={x + 3} y={y + 3} w={1.8} h={h - 6} c={c} />
    <Bar x={x + 7.5} y={y + (more ? 3.2 : (h - 3) / 2)} w={(w - 12) * t} h={3} c="dim" />
    {more && times(3, (i) => <Dot x={x + 9 + i * 4.6} y={y + h - 4} r={1.3} c={i ? 'edge' : c} />)}
  </>
);
const Head = ({ x, y, w, t = 18 }: { x: number; y: number; w: number; t?: number }) => (
  <>
    <Bar x={x} y={y} w={t} h={3} c="dim" />
    <Bar x={x} y={y + 6.5} w={w} h={0.9} r={0} c="edge" />
  </>
);

const COLUMNS: { t: number; cards: { c: Ink; t: number; more?: boolean }[] }[] = [
  { t: 15, cards: [{ c: 'blue', t: 0.8, more: true }, { c: 'green', t: 0.55 }, { c: 'orange', t: 0.7 }] },
  { t: 18, cards: [{ c: 'violet', t: 0.7, more: true }, { c: 'blue', t: 0.85, more: true }] },
  { t: 13, cards: [{ c: 'green', t: 0.6 }, { c: 'violet', t: 0.75 }] },
];

/** Open columns, next to each other. */
export function Columns() {
  return times(3, (i) => {
    const x = 10 + i * 48;
    let y = 24;
    return (
      <>
        <Head x={x} y={12} w={44} t={COLUMNS[i].t} />
        {times(COLUMNS[i].cards.length, (k) => {
          const card = COLUMNS[i].cards[k];
          const h = card.more ? 17 : 12;
          y += h + 3.5;
          return <Card x={x} y={y - h - 3.5} w={44} h={h} {...card} />;
        })}
      </>
    );
  });
}

/** One large part, with the small ones around it. */
export function Box() {
  const part = (x: number, y: number, w: number, h: number, t: number) => (
    <>
      <Bar x={x} y={y} w={w} h={h} r={6} c="edge" o={0.45} />
      <Bar x={x + 6} y={y + 6} w={t} h={3} c="dim" />
    </>
  );
  return (
    <>
      {part(8, 9, 36, 82, 14)}
      {times(4, (i) => (
        <Card x={12} y={23 + i * 12.5} w={28} h={9.5} c={(['blue', 'green', 'orange', 'edge'] as const)[i]} t={[0.8, 0.6, 0.9, 0.5][i]} />
      ))}
      {part(48, 9, 64, 82, 18)}
      {times(2, (i) => (
        <>
          <Bar x={53} y={23 + i * 32} w={54} h={28} r={4} c="ground" />
          <Bar x={56} y={27 + i * 32} w={2} h={20} c={i ? 'blue' : 'violet'} />
          <Bar x={62} y={28 + i * 32} w={[30, 36][i]} h={3} c="dim" />
          {times(2, (k) => (
            <>
              <Ring x={64} y={37.5 + i * 32 + k * 7} r={1.7} w={1.1} c={k ? 'dim' : i ? 'blue' : 'violet'} />
              <Bar x={69} y={36.3 + i * 32 + k * 7} w={[24, 18, 20, 27][i * 2 + k]} h={2.4} />
            </>
          ))}
        </>
      ))}
      {part(116, 9, 36, 39, 12)}
      {part(116, 52, 36, 39, 15)}
      {times(2, (i) => (
        <>
          <Card x={120} y={22 + i * 12} w={28} h={9.5} c={i ? 'green' : 'orange'} t={0.7} />
          <Card x={120} y={65 + i * 12} w={28} h={9.5} c={i ? 'violet' : 'green'} t={0.6} />
        </>
      ))}
    </>
  );
}

/** A row for each column, and a circle on each card. */
export function Rows() {
  return times(3, (i) => {
    const y = 9 + i * 29;
    const done = i === 2;
    return (
      <>
        <Head x={10} y={y} w={140} t={[15, 18, 13][i]} />
        {times([3, 2, 3][i], (k) => {
          const x = 10 + k * 48;
          return (
            <>
              <Bar x={x} y={y + 10.5} w={44} h={13} r={3} c="ground" />
              {done ? <Dot x={x + 6.5} y={y + 17} r={2.6} c="green" /> : <Ring x={x + 6.5} y={y + 17} r={2.2} w={1.2} c={(['blue', 'orange', 'violet'] as const)[(i + k) % 3]} />}
              <Bar x={x + 13} y={y + 15.5} w={[24, 18, 22][(i + k) % 3]} h={3} c={done ? 'edge' : 'dim'} />
            </>
          );
        })}
        {i === 1 && <Line d={`M106 ${y + 10.5}h44v13h-44z`} c="edge" w={0.9} dash="2.5 2.2" />}
      </>
    );
  });
}

export const Picture = Columns;
