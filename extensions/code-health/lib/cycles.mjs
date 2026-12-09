// Dependency cycles the change adds: strongly connected groups at head, through a changed node, that were not one group at base.

// Tarjan's strongly connected components, without recursion. Returns Map of node to component index.
export function components(graph) {
  const index = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const component = new Map()
  let counter = 0
  let found = 0
  const nodes = new Set(graph.keys())
  for (const targets of graph.values()) for (const target of targets) nodes.add(target)
  for (const root of nodes) {
    if (index.has(root)) continue
    const work = [{ node: root, edges: [...(graph.get(root) ?? [])], at: 0 }]
    index.set(root, counter)
    low.set(root, counter++)
    stack.push(root)
    onStack.add(root)
    while (work.length > 0) {
      const frame = work.at(-1)
      if (frame.at < frame.edges.length) {
        const next = frame.edges[frame.at++]
        if (!index.has(next)) {
          index.set(next, counter)
          low.set(next, counter++)
          stack.push(next)
          onStack.add(next)
          work.push({ node: next, edges: [...(graph.get(next) ?? [])], at: 0 })
        } else if (onStack.has(next)) {
          low.set(frame.node, Math.min(low.get(frame.node), index.get(next)))
        }
        continue
      }
      work.pop()
      const parent = work.at(-1)
      if (parent) low.set(parent.node, Math.min(low.get(parent.node), low.get(frame.node)))
      if (low.get(frame.node) === index.get(frame.node)) {
        let member
        do {
          member = stack.pop()
          onStack.delete(member)
          component.set(member, found)
        } while (member !== frame.node)
        found++
      }
    }
  }
  return component
}

const hasEdge = (graph, from, to) => graph.get(from)?.has(to) === true

// Shortest path from start to goal inside the group, or null.
function pathWithin(graph, start, goal, members) {
  const previous = new Map([[start, null]])
  const queue = [start]
  while (queue.length > 0) {
    const node = queue.shift()
    if (node === goal) {
      const path = []
      for (let at = node; at !== null; at = previous.get(at)) path.unshift(at)
      return path
    }
    for (const next of graph.get(node) ?? []) {
      if (members.has(next) && !previous.has(next)) {
        previous.set(next, node)
        queue.push(next)
      }
    }
  }
  return null
}

// Each new cycle as a list of nodes, first node repeated at the end; at most `max`.
export function newCycles(head, base, changed, max = 3) {
  const headGroups = components(head)
  const baseGroups = components(base)
  const members = new Map()
  for (const [node, group] of headGroups) {
    if (!members.has(group)) members.set(group, new Set())
    members.get(group).add(node)
  }
  const cycles = []
  for (const group of members.values()) {
    if (group.size < 2 || ![...group].some((node) => changed.has(node))) continue
    const baseIds = new Set([...group].map((node) => baseGroups.get(node) ?? `none:${node}`))
    if (baseIds.size === 1) continue
    // Name the cycle through an edge the change added.
    let cycle = null
    for (const from of group) {
      if (!changed.has(from)) continue
      for (const to of head.get(from) ?? []) {
        if (!group.has(to) || hasEdge(base, from, to)) continue
        const back = pathWithin(head, to, from, group)
        if (back !== null) cycle = [from, ...back]
        if (cycle !== null) break
      }
      if (cycle !== null) break
    }
    if (cycle === null) {
      const start = [...group].find((node) => changed.has(node))
      const loop = [...(head.get(start) ?? [])].filter((next) => group.has(next)).map((next) => pathWithin(head, next, start, group)).find((found) => found !== null)
      cycle = loop ? [start, ...loop] : [start, start]
    }
    cycles.push(cycle)
    if (cycles.length >= max) break
  }
  return cycles
}
