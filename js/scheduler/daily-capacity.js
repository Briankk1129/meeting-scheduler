// Find the largest matching with both slot and date limits. Residual paths can
// move teachers within this pass to make room for someone with fewer choices.
export function matchWithinCapacity(teachers, slots, slotCapacity, dateCapacity) {
  const graph = new Map();
  const source = Symbol('source'), sink = Symbol('sink');
  const edgesFrom = node => {
    if (!graph.has(node)) graph.set(node, []);
    return graph.get(node);
  };
  function connect(from, to, capacity) {
    const forward = { to, capacity };
    const reverse = { to: from, capacity: 0, reverse: forward };
    forward.reverse = reverse;
    edgesFrom(from).push(forward);
    edgesFrom(to).push(reverse);
    return forward;
  }

  const slotNodes = new Map();
  const dateNodes = new Map();
  for (const slot of slots) {
    const date = slot.date ?? slot.id;
    const capacity = slotCapacity(slot);
    if (capacity <= 0 || dateCapacity(date) <= 0) continue;
    if (!dateNodes.has(date)) {
      const node = Symbol('date');
      dateNodes.set(date, node);
      connect(node, sink, dateCapacity(date));
    }
    const node = Symbol('slot');
    slotNodes.set(slot.id, node);
    connect(node, dateNodes.get(date), capacity);
  }

  const choices = teachers.map(teacher => {
    const node = Symbol('teacher');
    connect(source, node, 1);
    return teacher.slots.filter(slot => slotNodes.has(slot.id)).map(slot => ({
      slotId: slot.id,
      edge: connect(node, slotNodes.get(slot.id), 1),
    }));
  });

  while (true) {
    const incoming = new Map([[source, null]]);
    const queue = [source];
    for (let i = 0; i < queue.length && !incoming.has(sink); i++) {
      for (const edge of edgesFrom(queue[i])) {
        if (edge.capacity <= 0 || incoming.has(edge.to)) continue;
        incoming.set(edge.to, edge);
        queue.push(edge.to);
      }
    }
    if (!incoming.has(sink)) break;
    for (let node = sink; node !== source;) {
      const edge = incoming.get(node);
      edge.capacity--;
      edge.reverse.capacity++;
      node = edge.reverse.to;
    }
  }

  return choices.flatMap((options, index) => {
    const matched = options.find(({ edge }) => edge.capacity === 0);
    return matched ? [{ teacher: teachers[index], slotId: matched.slotId }] : [];
  });
}
