// Both starting territories are related by a half turn about the middle ford.
export const WIDTH = 220, HEIGHT = 160
export const spawns = [{ x: 50, z: 110 }, { x: 170, z: 50 }]
export const crossings = [35, 80, 125]
export const riverX = z => 110 - 22 * Math.sin((z - 80) * 0.041) - 2.5 * Math.sin((z - 80) * 0.145)
export const riverWidth = z => 7.6 + 1.35 * Math.cos((z - 80) * 0.22) + 0.65 * Math.cos((z - 80) * 0.54)
export function shore(x,z) { return Math.abs(x-riverX(z)) - riverWidth(z) }

function mirrored(points) {
  return points.concat(points.map(([x,z,r]) => [WIDTH-x,HEIGHT-z,r])).map(([x,z,r])=>({x,z,r}))
}
export const deposits = mirrored([
  [27,113],[69,121],[59,83],[18,79],[74,92],[49,144],
  [108,112],[93,43],[22,21],[55,31],[101,68],[70,13]
])
export const cliffs = mirrored([
  [7,96,9],[11,106,6],[6,116,8],[4,132,10],[19,143,9],[30,138,6],
  [37,79,7],[28,73,6],[44,75,5],[69,63,9],[76,61,5],
  [63,140,6],[71,146,9],[87,155,8],[15,44,9],[6,40,6],
  [108,135,8],[115,140,6],[130,104,8],[121,101,5],
  [38,14,7],[45,9,5],[86,20,7],[103,7,10]
])
export function blocked(x,z,r=0) {
  if (x<r || z<r || x>WIDTH-r || z>HEIGHT-r) return true
  if (shore(x,z)<r && !crossings.some(c=>Math.abs(z-c)<=8.5-r)) return true
  return cliffs.some(p=> (x-p.x)**2+(z-p.z)**2 < (r+p.r)**2)
}
