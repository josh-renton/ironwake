// Draw the terrain from the same world coordinates used by pathfinding.
// The field map and briefing cards use different overlays on the same canvas.
const charts = new Map()
const palettes = {
  talus: [[87,119,80], [32,85,98], [85,89,85], [154,154,108]],
  frost: [[170,196,208], [37,99,135], [94,126,147], [204,225,232]],
  ember: [[173,107,66], [34,97,105], [124,64,46], [223,166,101]],
}

export function chart(field) {
  if(charts.has(field.id))return charts.get(field.id)
  const {WIDTH:W,HEIGHT:H,shore,spans,halfWidth,cliffs,deposits}=field
  const canvas=document.createElement('canvas')
  canvas.width=528;canvas.height=384
  const ctx=canvas.getContext('2d'),img=ctx.createImageData(canvas.width,canvas.height)
  const [ground,water,rock,sand]=field.chart??palettes[field.theme]
  const scale=canvas.width/W
  let seed=77
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223|0)>>>0)/4294967296
  for(let j=0;j<canvas.height;j++){
    const z=j/scale
    const ridges=cliffs.filter(p=>Math.abs(p.z-z)<p.r+2)
    for(let i=0;i<canvas.width;i++){
      const x=i/scale, bank=shore(x,z)
      const eroded=rand()*.7+Math.sin((x-z)*.67)*.48
      const cliff=ridges.find(p=>(x-p.x)**2+(z-p.z)**2<(p.r+eroded)**2)
      const color=bank<0?water:cliff?rock:bank<1.7?sand:ground
      const n=Math.sin(x*.12+Math.sin(z*.25)*1.7)+Math.cos(z*.19+x*.1)+Math.sin((x-z)*.56)
      let shade=.94+n*.041+rand()*.17
      if(cliff)shade+=.36*(cliff.x-x+cliff.z-z)/cliff.r+rand()*.24-.16
      if(bank<0)shade+=Math.max(0,.65+bank*.12)-.14
      const k=(j*canvas.width+i)*4
      for(let c=0;c<3;c++)img.data[k+c]=color[c]*shade
      img.data[k+3]=255
    }
  }
  ctx.putImageData(img,0,0)
  ctx.scale(scale,scale)
  for(const {left,right,z} of spans){
    ctx.fillStyle='#9c9981';ctx.fillRect(left,z-halfWidth,right-left,halfWidth*2)
    ctx.fillStyle='#454b4d';ctx.fillRect(left,z-halfWidth+1,right-left,halfWidth*2-2)
    ctx.fillStyle='#c7c3b4'
    for(let x=left+2;x<right-1;x+=4)ctx.fillRect(x,z-.5,2,1)
  }
  ctx.strokeStyle='#d5efff35';ctx.lineWidth=.4
  ctx.beginPath()
  for(let x=0;x<W;x+=W/11){ctx.moveTo(x,0);ctx.lineTo(x,H)}
  for(let z=0;z<H;z+=H/8){ctx.moveTo(0,z);ctx.lineTo(W,z)}
  ctx.stroke()
  const preview=document.createElement('canvas')
  preview.width=canvas.width;preview.height=canvas.height
  const pc=preview.getContext('2d')
  pc.drawImage(canvas,0,0)
  for(const p of deposits){
    pc.save();pc.translate(p.x*scale,p.z*scale);pc.rotate(Math.PI/4)
    const r=p.rich?6:3
    pc.fillStyle=p.rich?'#ffd96a':'#fffde4';pc.strokeStyle='#122435ca';pc.lineWidth=2
    pc.fillRect(-r,-r,2*r,2*r);pc.strokeRect(-r,-r,2*r,2*r);pc.restore()
  }
  field.spawns.forEach((p,team)=>{
    const x=p.x*scale,y=p.z*scale
    pc.strokeStyle='#0a1c29';pc.lineWidth=4;pc.fillStyle=team?'#ff6a56':'#44d8ff'
    pc.beginPath();pc.arc(x,y,14,0,Math.PI*2);pc.fill();pc.stroke()
    pc.strokeStyle='#ecf9ff';pc.lineWidth=2
    pc.beginPath();pc.arc(x,y,18,0,Math.PI*2);pc.stroke()
  })
  const entry={canvas,preview:preview.toDataURL('image/jpeg',.91)}
  charts.set(field.id,entry)
  return entry
}
