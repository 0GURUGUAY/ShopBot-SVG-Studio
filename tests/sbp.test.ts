// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { offsetClosedContour, parseSvg, type Contour } from '../src/geometry';
import { estimateCutTimeMinutes, generateSbp, getToolpaths, placeContours, validate, type Settings } from '../src/sbp';
const settings:Settings={bitDiameter:3.175,totalDepth:6,passDepth:2,safeZ:10,feedXY:1200,feedZ:300,slowFinalPass:false,operation:'cut',pocketStepPercent:100,cutSide:'centerline',origin:'bottom-right',machineWidth:500,machineHeight:500,stockWidth:200,stockHeight:100,stockThickness:18,offsetRight:10,offsetBottom:10,rotation:0};
const rect=`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect x="10" y="10" width="30" height="20"/></svg>`;
describe('SVG → SBP baseline',()=>{
 it('reads SVG physical dimensions and closed rectangles',()=>{const r=parseSvg(rect);expect(r.width).toBeCloseTo(100);expect(r.height).toBeCloseTo(50);expect(r.contours).toHaveLength(1);expect(r.contours[0].closed).toBe(true);});
 it('applies rotate transforms to SVG contours',()=>{
  const r=parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><rect x="10" y="10" width="10" height="40" transform="rotate(30 15 30)"/></svg>`);
  const points=r.contours[0].points;
  expect(points[0].x).not.toBeCloseTo(points[1].x,1);
  expect(r.warnings.some(w=>w.includes('transformations SVG'))).toBe(false);
 });
 it('parses relative Bézier path commands and closes the contour',()=>{
  const r=parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="30mm" viewBox="0 0 30 30"><path d="M5 5 c0 10 10 10 10 0 z"/></svg>`);
  expect(r.contours).toHaveLength(1);
  expect(r.contours[0].closed).toBe(true);
  expect(r.contours[0].points[0]).toEqual(r.contours[0].points[r.contours[0].points.length-1]);
 });
 it('rejects open contours for cutting',()=>{const r=parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="50mm"><line x1="1" y1="1" x2="20" y2="20"/></svg>`);expect(validate(r.contours,settings).errors.some(e=>e.includes('ouvert'))).toBe(true);});
 it('generates metric absolute moves and successive depth passes',()=>{const r=parseSvg(rect);const code=generateSbp(r.contours,settings);expect(code).toContain('SA');expect(code).toContain('MZ,-2');expect(code).toContain('MZ,-4');expect(code).toContain('MZ,-6');expect(code).toContain('JZ,10');});
 it('adds a cut-height comment immediately before every depth change',()=>{
  const code=generateSbp(parseSvg(rect).contours,settings);
  const depthLines=code.split('\r\n').filter(line=>line.startsWith('MZ,'));
  const heightComments=code.split('\r\n').filter(line=>line.startsWith("' ----------------- Hauteur de coupe :"));
  expect(heightComments).toEqual(depthLines.map(line=>`' ----------------- Hauteur de coupe : ${line.slice(3)} mm`));
 });
 it('splits the final depth slice and halves both feed rates only for its last half',()=>{
  const code=generateSbp(parseSvg(rect).contours,{...settings,slowFinalPass:true});
  expect(code.match(/^MZ,/gm)).toHaveLength(4);
  expect(code).toContain('MZ,-5');
  expect(code).toContain('MZ,-6');
  expect(code).toContain('MS,10,10,2.5');
  expect(code).toContain('MS,20,20,5');
  expect(code.indexOf('MS,10,10,2.5')).toBeLessThan(code.indexOf('MZ,-6'));
  expect(code.indexOf('MZ,-6')).toBeLessThan(code.lastIndexOf('MS,20,20,5'));
 });
 it('splits a partial final depth slice evenly',()=>{
  const code=generateSbp(parseSvg(rect).contours,{...settings,totalDepth:5.5,slowFinalPass:true});
  expect(code).toContain('MZ,-4.75');
  expect(code).toContain('MZ,-5.5');
 });
 it('blocks invalid settings',()=>{expect(()=>generateSbp(parseSvg(rect).contours,{...settings,passDepth:0})).toThrow(/profondeur par passe/);});
 it('retracts to safe Z before finishing with exactly JH then C7',()=>{
  const code=generateSbp(parseSvg(rect).contours,settings);
  expect(code.endsWith("' End of program\r\nJZ,10\r\nJH\r\nC7\r\n")).toBe(true);
  expect(code.match(/^C7\r?$/gm)).toHaveLength(1);
 });
 it('rejects executable lines in project comments',()=>{
  expect(()=>generateSbp(parseSvg(rect).contours,settings,['MZ,-999'])).toThrow(/Commentaire/);
  expect(()=>generateSbp(parseSvg(rect).contours,settings,["' comment\r\nMZ,-999"])).toThrow(/Commentaire/);
 });
 it('starts with the exact requested routine before any generated motion',()=>{
  const code=generateSbp(parseSvg(rect).contours,settings);
  expect(code.split('\r\n').slice(0,4)).toEqual(['VC, 3.175,,,25.4,0,10,25.4,0,0,0,Z,8','JH,',"C6, 'mise en route du moteur",'PAUSE']);
  expect(code.indexOf('\r\nPAUSE\r\n')).toBeLessThan(code.indexOf('\r\nSA\r\n'));
  expect(code.match(/^C6,/gm)).toHaveLength(1);
  expect(code).not.toContain('Spindle is NOT started automatically');
 });
 it.each([3.175,4,6,8,5.9])('uses the selected tool diameter %s in VC without changing other parameters',bitDiameter=>{
  const code=generateSbp(parseSvg(rect).contours,{...settings,bitDiameter});
  expect(code.split('\r\n')[0]).toBe(`VC, ${bitDiameter},,,25.4,0,10,25.4,0,0,0,Z,8`);
 });
 it('simplifies smooth curves to reduce generated movement lines',()=>{
  const circle=`<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><circle cx="50" cy="50" r="20"/></svg>`;
  const contour=parseSvg(circle).contours[0];
  const code=generateSbp([contour],{...settings,totalDepth:2,passDepth:2});
  expect((code.match(/^M2,/gm)||[]).length).toBeLessThan(contour.points.length/3);
 });
});


describe('estimated cutting time',()=>{
 const contours=()=>parseSvg(rect).contours;
 it('sums XY cutting and safe-Z plunges over all three passes',()=>{
  expect(estimateCutTimeMinutes(contours(),settings)).toBeCloseTo(3*100/1200+(12+14+16)/300);
 });
 it('counts a partial final pass at its actual depth',()=>{
  expect(estimateCutTimeMinutes(contours(),{...settings,totalDepth:5.5})).toBeCloseTo(3*100/1200+(12+14+15.5)/300);
 });
 it('includes both split passes and halves XY and Z feeds on the last one',()=>{
  expect(estimateCutTimeMinutes(contours(),{...settings,slowFinalPass:true})).toBeCloseTo(5*100/1200+(12+14+15+2*16)/300);
 });
 it('handles a single split pass',()=>{
  expect(estimateCutTimeMinutes(contours(),{...settings,totalDepth:1,slowFinalPass:true})).toBeCloseTo(3*100/1200+(10.5+2*11)/300);
 });
 it('adds all contours and responds to feed changes',()=>{
  const single=estimateCutTimeMinutes(contours(),settings);
  expect(estimateCutTimeMinutes([...contours(),...contours()],settings)).toBeCloseTo(2*single);
  expect(estimateCutTimeMinutes(contours(),{...settings,feedXY:2400,feedZ:600})).toBeCloseTo(single/2);
 });
 it('uses compensated toolpath lengths',()=>{
  const s={...settings,cutSide:'outside' as const,totalDepth:2};
  const path=getToolpaths(contours(),s)[0].points;
  const length=path.reduce((sum,p,i)=>i===0?sum:sum+Math.hypot(p.x-path[i-1].x,p.y-path[i-1].y),0);
  expect(estimateCutTimeMinutes(contours(),s)).toBeCloseTo(length/1200+12/300);
  expect(estimateCutTimeMinutes(contours(),s)).toBeGreaterThan(estimateCutTimeMinutes(contours(),{...s,cutSide:'centerline'}));
 });
 it.each([{passDepth:0},{feedXY:0},{feedZ:NaN}])('rejects invalid settings instead of estimating them: %j',invalid=>{
  expect(()=>estimateCutTimeMinutes(contours(),{...settings,...invalid})).toThrow();
 });
});

describe('compensation de contour',()=>{
 const ccw:Contour={label:'rectangle CCW',closed:true,points:[{x:0,y:0},{x:100,y:0},{x:100,y:50},{x:0,y:50},{x:0,y:0}]};
 const cw:Contour={label:'rectangle CW',closed:true,points:[...ccw.points].reverse()};
 const bounds=(pts:{x:number;y:number}[])=>({minX:Math.min(...pts.map(p=>p.x)),maxX:Math.max(...pts.map(p=>p.x)),minY:Math.min(...pts.map(p=>p.y)),maxY:Math.max(...pts.map(p=>p.y))});
 it('expands an exterior contour by 3 mm regardless of path direction',()=>{
  for(const contour of [ccw,cw]){const b=bounds(offsetClosedContour(contour,3));expect(b.minX).toBeCloseTo(-3,2);expect(b.maxX).toBeCloseTo(103,2);expect(b.minY).toBeCloseTo(-3,2);expect(b.maxY).toBeCloseTo(53,2);}
 });

 describe('usinage de poche',()=>{
  const pocket={...settings,operation:'pocket' as const,bitDiameter:4,totalDepth:4,passDepth:2,pocketStepPercent:100};
  it('fills a rectangular pocket with bounded passes at each depth',()=>{
   const contours=parseSvg(rect).contours;
   const paths=getToolpaths(contours,pocket);
   expect(paths.length).toBeGreaterThan(1);
   expect(paths.every(path=>path.closed&&path.points[0].x===path.points.at(-1)?.x&&path.points[0].y===path.points.at(-1)?.y)).toBe(true);
   const widths=paths.map(path=>bounds(path.points).maxX-bounds(path.points).minX);
   expect(widths.every((width,i)=>i===0||width<=widths[i-1])).toBe(true);
   const all=paths.flatMap(path=>path.points);
   expect(Math.min(...all.map(p=>p.x))).toBeGreaterThanOrEqual(-38.001);
   expect(Math.max(...all.map(p=>p.x))).toBeLessThanOrEqual(-11.999);
   expect(Math.min(...all.map(p=>p.y))).toBeGreaterThanOrEqual(11.999);
   expect(Math.max(...all.map(p=>p.y))).toBeLessThanOrEqual(28.001);
   const code=generateSbp(contours,pocket);
   expect(code.match(/^MZ,-2\r?$/gm)).toHaveLength(paths.length);
   expect(code.match(/^MZ,-4\r?$/gm)).toHaveLength(paths.length);
   expect(code).toContain('M2,');
  });
  it('rejects nested, intersecting and too-small pockets',()=>{
   const contours=parseSvg(rect).contours;
   const inner={...contours[0],points:contours[0].points.map(p=>({x:(p.x-10)/3+15,y:(p.y-20)/3+25}))};
   expect(()=>getToolpaths([contours[0],inner],pocket)).toThrow(/imbriqués/);
   const overlap={...contours[0],points:contours[0].points.map(p=>({x:p.x+10,y:p.y}))};
   expect(()=>getToolpaths([contours[0],overlap],pocket)).toThrow(/superposés/);
   expect(()=>getToolpaths(contours,{...pocket,bitDiameter:40})).toThrow(/trop grande/);
  });
  it('rejects invalid stepover instead of generating an incomplete program',()=>{
   for(const pocketStepPercent of [0,101,NaN])expect(()=>generateSbp(parseSvg(rect).contours,{...pocket,pocketStepPercent})).toThrow();
  });
  it('fills curved and concave pockets or explicitly rejects incomplete coverage',()=>{
   const drawings=[
    '<circle cx="30" cy="30" r="20"/>',
    '<path d="M5 5 H45 V15 H20 V45 H5 Z"/>'
   ];
   for(const drawing of drawings){
    const contours=parseSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60">${drawing}</svg>`).contours;
    const code=generateSbp(contours,{...pocket,pocketStepPercent:50});
    expect(code.match(/^M2,/gm)!.length).toBeGreaterThan(5);
   }
  });
  it('covers the machinable interior of a rectangle at 100% stepover',()=>{
   const paths=getToolpaths(parseSvg(rect).contours,pocket);
   const distanceToSegment=(x:number,y:number,a:{x:number;y:number},b:{x:number;y:number})=>{
    const dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy)));
    return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
   };
   for(let x=-38;x<=-12;x+=0.5)for(let y=12;y<=28;y+=0.5){
    const distance=Math.min(...paths.flatMap(path=>path.points.slice(1).map((point,i)=>distanceToSegment(x,y,path.points[i],point))));
    expect(distance).toBeLessThanOrEqual(2.001);
   }
  });
  it('covers a circular pocket including its center at 100% stepover',()=>{
   const circle='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60"><circle cx="30" cy="30" r="20"/></svg>';
   const contours=parseSvg(circle).contours;
   const paths=getToolpaths(contours,pocket);
   const b=bounds(placeContours(contours,pocket)[0].points);
   const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2;
   const distanceToSegment=(x:number,y:number,a:{x:number;y:number},b:{x:number;y:number})=>{
    const dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy)));
    return Math.hypot(x-a.x-t*dx,y-a.y-t*dy);
   };
   for(let dx=-18;dx<=18;dx+=1)for(let dy=-18;dy<=18;dy+=1){
    if(dx*dx+dy*dy>18*18)continue;
    const distance=Math.min(...paths.flatMap(path=>path.points.slice(1).map((point,i)=>distanceToSegment(cx+dx,cy+dy,path.points[i],point))));
    expect(distance).toBeLessThanOrEqual(2.13);
   }
  });
  it('adds an intermediate contour when full-width steps would leave the center uncut',()=>{
   const circle='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60"><circle cx="30" cy="30" r="22"/></svg>';
   const contours=parseSvg(circle).contours;
   const paths=getToolpaths(contours,pocket);
   const b=bounds(placeContours(contours,pocket)[0].points);
   const cx=(b.minX+b.maxX)/2,cy=(b.minY+b.maxY)/2;
   expect(paths.some(path=>Math.max(...path.points.map(p=>Math.hypot(p.x-cx,p.y-cy)))<2.1)).toBe(true);
  });
  it('continues inward when a pocket splits into separate lobes',()=>{
   const drawing='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="40mm" viewBox="0 0 60 40"><path d="M5 5 H25 V12 H35 V5 H55 V35 H35 V28 H25 V35 H5 Z"/></svg>';
   const contours=parseSvg(drawing).contours;
   const paths=getToolpaths(contours,{...pocket,pocketStepPercent:50});
   const b=bounds(placeContours(contours,pocket)[0].points),middle=(b.minX+b.maxX)/2;
   expect(paths.some(path=>bounds(path.points).maxX<middle)).toBe(true);
   expect(paths.some(path=>bounds(path.points).minX>middle)).toBe(true);
   expect(paths.every(path=>path.closed)).toBe(true);
  });
  it('keeps the cutter within a concave boundary along the whole pocket path',()=>{
   const drawing='<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="60mm" viewBox="0 0 60 60"><path d="M5 5 H45 V15 H20 V45 H5 Z"/></svg>';
   const contours=parseSvg(drawing).contours;
   const boundary=placeContours(contours,pocket)[0].points;
   const paths=getToolpaths(contours,{...pocket,pocketStepPercent:50});
   const distance=(p:{x:number;y:number},a:{x:number;y:number},b:{x:number;y:number})=>{
    const dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy)));
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
   };
   for(const path of paths)for(let i=1;i<path.points.length;i++)for(let n=0;n<=10;n++){
    const a=path.points[i-1],b=path.points[i],t=n/10;
    const point={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
    const crossings=boundary.slice(1).filter((edge,j)=>{
     const start=boundary[j];
     return (start.y>point.y)!==(edge.y>point.y)&&point.x<(edge.x-start.x)*(point.y-start.y)/(edge.y-start.y)+start.x;
    }).length;
    expect(crossings%2).toBe(1);
    expect(Math.min(...boundary.slice(1).map((edge,j)=>distance(point,boundary[j],edge)))).toBeGreaterThanOrEqual(1.99);
   }
  });
 });
 it('shrinks an interior contour by 3 mm regardless of path direction',()=>{
  for(const contour of [ccw,cw]){const b=bounds(offsetClosedContour(contour,-3));expect(b.minX).toBeCloseTo(3,2);expect(b.maxX).toBeCloseTo(97,2);expect(b.minY).toBeCloseTo(3,2);expect(b.maxY).toBeCloseTo(47,2);}
 });
});
