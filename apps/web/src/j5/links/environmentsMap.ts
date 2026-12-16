// D47: linking two servers is one flow for messages and actions. Upstream's map links and forgets
// through upstream's flow alone, so Settings keeps the list until the map knows J5's link pairs.
// Typed wide so upstream's map branch still compiles.
export const ENVIRONMENTS_MAP_OFFERED: boolean = false;
