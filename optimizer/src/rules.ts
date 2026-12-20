export type Placement = { guest_id: number; group_id: string; unit_number: number };
export type Rule = { g1_id: string; g2_id: string };
/** Group-level separation: members of separated groups must be >= distance units apart. */
export function separationProblem(group_id: string, unit: number, guest_id: number, placements: Placement[], rules: Rule[], distance: number, ignore: number[] = []) {
  for (const r of rules) {
    const other = r.g1_id === group_id ? r.g2_id : r.g2_id === group_id ? r.g1_id : null;
    if (!other) continue;
    for (const p of placements)
      if (p.group_id === other && p.guest_id !== guest_id && !ignore.includes(p.guest_id) && Math.abs(p.unit_number - unit) < distance)
        return `Separation rule violated: group ${group_id} must stay at least ${distance} unit(s) away from group ${other}`;
  }
  return null;
}
/** Independent validation of a complete assignment set (used for optimizer output and approval). */
export function validateAll(guests: any[], seats: any[], assigns: { guest_id: number; seat_id: number }[], rules: Rule[], distance: number) {
  const problems: string[] = []; const seatMap = new Map(seats.map(s => [s.seat_id, s])); const gMap = new Map(guests.map(g => [g.guest_id, g]));
  const seenG = new Set<number>(), seenS = new Set<number>();
  for (const a of assigns) {
    if (!gMap.has(a.guest_id)) problems.push(`Unknown guest ${a.guest_id}`);
    if (!seatMap.has(a.seat_id)) problems.push(`Unknown seat ${a.seat_id}`);
    if (seenG.has(a.guest_id)) problems.push(`Guest ${a.guest_id} assigned twice`); seenG.add(a.guest_id);
    if (seenS.has(a.seat_id)) problems.push(`Seat ${a.seat_id} used twice`); seenS.add(a.seat_id);
  }
  for (const g of guests) if (!seenG.has(g.guest_id)) problems.push(`Guest ${g.name} is not assigned`);
  if (problems.length) return problems;
  const placements: Placement[] = assigns.map(a => ({ guest_id: a.guest_id, group_id: gMap.get(a.guest_id).group_id, unit_number: seatMap.get(a.seat_id).unit.unit_number }));
  for (const a of assigns) {
    const g = gMap.get(a.guest_id), s = seatMap.get(a.seat_id);
    if (g.accessibility_required && !s.is_accessible) problems.push(`${g.name} needs an accessible seat`);
    const sp = separationProblem(g.group_id, s.unit.unit_number, g.guest_id, placements, rules, distance); if (sp) problems.push(sp);
  }
  return [...new Set(problems)];
}
