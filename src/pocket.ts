import ClipperLib, { type Path, type Paths } from 'clipper-lib';
import type { Contour } from './geometry';

const scale=1000;
const arcTolerance=5;
const maxLevels=2000;
const maxUncoveredArea=0.05;

function orientation(a:ClipperLib.IntPoint,b:ClipperLib.IntPoint,c:ClipperLib.IntPoint):number {
 return (b.X-a.X)*(c.Y-a.Y)-(b.Y-a.Y)*(c.X-a.X);
}
function intersects(a:ClipperLib.IntPoint,b:ClipperLib.IntPoint,c:ClipperLib.IntPoint,d:ClipperLib.IntPoint):boolean {
 const abC=orientation(a,b,c),abD=orientation(a,b,d),cdA=orientation(c,d,a),cdB=orientation(c,d,b);
 const on=(p:ClipperLib.IntPoint,q:ClipperLib.IntPoint,r:ClipperLib.IntPoint)=>
  r.X>=Math.min(p.X,q.X)&&r.X<=Math.max(p.X,q.X)&&r.Y>=Math.min(p.Y,q.Y)&&r.Y<=Math.max(p.Y,q.Y);
 return (abC===0&&on(a,b,c))||(abD===0&&on(a,b,d))||(cdA===0&&on(c,d,a))||(cdB===0&&on(c,d,b))||
  ((abC>0)!==(abD>0)&&(cdA>0)!==(cdB>0));
}
function edgesIntersect(a:Path,b:Path,same:boolean):boolean {
 for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++){
  if(same&&(i===j||(i+1)%a.length===j||(j+1)%a.length===i))continue;
  if(intersects(a[i],a[(i+1)%a.length],b[j],b[(j+1)%b.length]))return true;
 }
 return false;
}
function polygon(contour:Contour):Path {
 if(!contour.closed||contour.points.length<4)throw new Error(`${contour.label} : une poche exige un contour fermé valide.`);
 if(contour.points.length>3000)throw new Error(`${contour.label} : contour trop complexe pour une poche.`);
 const points=contour.points.slice(0,-1).map(p=>({X:Math.round(p.x*scale),Y:Math.round(p.y*scale)}));
 if(points.some(p=>!Number.isSafeInteger(p.X)||!Number.isSafeInteger(p.Y)))
  throw new Error(`${contour.label} : coordonnées de poche invalides.`);
 if(points.some((p,i)=>p.X===points[(i+1)%points.length].X&&p.Y===points[(i+1)%points.length].Y)||
    Math.abs(ClipperLib.Clipper.Area(points))<1||edgesIntersect(points,points,true))
  throw new Error(`${contour.label} : contour de poche invalide ou auto-intersecté.`);
 if(!ClipperLib.Clipper.Orientation(points))points.reverse();
 return points;
}
function offset(paths:Paths,delta:number,endType:ClipperLib.EndType):Paths {
 const result:Paths=[];
 const operation=new ClipperLib.ClipperOffset(2,arcTolerance);
 operation.AddPaths(paths,ClipperLib.JoinType.jtRound,endType);
 operation.Execute(result,delta);
 return result;
}
function difference(subject:Paths,clip:Paths):Paths {
 const result:Paths=[];
 const operation=new ClipperLib.Clipper();
 operation.AddPaths(subject,ClipperLib.PolyType.ptSubject,true);
 operation.AddPaths(clip,ClipperLib.PolyType.ptClip,true);
 if(!operation.Execute(ClipperLib.ClipType.ctDifference,result,ClipperLib.PolyFillType.pftNonZero,ClipperLib.PolyFillType.pftNonZero))
  throw new Error('Impossible de vérifier la couverture de la poche.');
 return result;
}
function intersection(subject:Paths,clip:Paths):Paths {
 const result:Paths=[];
 const operation=new ClipperLib.Clipper();
 operation.AddPaths(subject,ClipperLib.PolyType.ptSubject,true);
 operation.AddPaths(clip,ClipperLib.PolyType.ptClip,true);
 if(!operation.Execute(ClipperLib.ClipType.ctIntersection,result,ClipperLib.PolyFillType.pftNonZero,ClipperLib.PolyFillType.pftNonZero))
  throw new Error('Impossible de calculer les contours de la poche.');
 return result;
}
const area=(paths:Paths)=>Math.abs(paths.reduce((sum,path)=>sum+ClipperLib.Clipper.Area(path),0))/(scale*scale);

function concentricPaths(centers:Paths,radius:number,step:number,label:string):Paths {
 const cleaned=ClipperLib.Clipper.CleanPolygons(centers,5);
 // Restrict simplified geometry to the original cutter-center region.
 const clipped=cleaned.length?intersection(cleaned,centers):[];
 const simplified=clipped.length?clipped:centers;
 const levels:{distance:number;paths:Paths}[]=[{distance:0,paths:centers}];
 const distances=new Set([0]);
 let iterations=0,pathCount=centers.length;
 const addLevel=(distance:number,paths:Paths)=>{
  pathCount+=paths.length;
  if(pathCount>maxLevels)throw new Error('Trop de passages de poche : augmentez la largeur de passe ou la taille de la fraise.');
  levels.push({distance,paths});
 };
 if(pathCount>maxLevels)throw new Error('Trop de passages de poche : augmentez la largeur de passe ou la taille de la fraise.');
 const pathsAt=(distance:number):Paths=>{
  if(++iterations>maxLevels)throw new Error('Trop de passages de poche : augmentez la largeur de passe ou la taille de la fraise.');
  return offset(simplified,-distance,ClipperLib.EndType.etClosedPolygon);
 };
 for(let distance=step;;distance+=step){
  const paths=pathsAt(distance);
  if(!paths.length)break;
  addLevel(distance,paths);distances.add(distance);
 }
 const reachable=offset(centers,radius,ClipperLib.EndType.etClosedPolygon);
 const swept=offset(levels.flatMap(level=>level.paths),radius,ClipperLib.EndType.etClosedLine);
 if(!reachable.length||!swept.length)throw new Error(`${label} : impossible de vérifier la couverture de la poche.`);
 let uncovered=difference(reachable,swept);
 for(let divisions=2;area(uncovered)>maxUncoveredArea&&divisions<=64;divisions*=2){
  for(let index=1;;index+=2){
   const distance=Math.round(index*step/divisions);
   if(distance<1)continue;
   if(distances.has(distance))continue;
   distances.add(distance);
   const paths=pathsAt(distance);
   if(!paths.length)break;
   const candidate=offset(paths,radius,ClipperLib.EndType.etClosedLine);
   if(!candidate.length)continue;
   const remaining=difference(uncovered,candidate);
   if(area(uncovered)-area(remaining)>0.000001){
    addLevel(distance,paths);
    uncovered=remaining;
    if(area(uncovered)<=maxUncoveredArea)break;
   }
  }
 }
 if(area(uncovered)>maxUncoveredArea)throw new Error(`${label} : la poche ne peut pas être entièrement couverte avec cette fraise. Réduisez la largeur de passe ou utilisez un autre logiciel CAM.`);
 return levels.sort((a,b)=>a.distance-b.distance).flatMap(level=>level.paths);
}
export function getPocketPaths(contours:Contour[],diameter:number,stepPercent:number):Contour[] {
 if(!Number.isFinite(diameter)||diameter<=0||!Number.isFinite(stepPercent)||stepPercent<=0||stepPercent>100)
  throw new Error('Diamètre ou largeur de passe de poche invalide.');
 const polygons=contours.map(polygon);
 for(let i=0;i<polygons.length;i++)for(let j=i+1;j<polygons.length;j++){
  if(edgesIntersect(polygons[i],polygons[j],false)||
     ClipperLib.Clipper.PointInPolygon(polygons[i][0],polygons[j])!==0||
     ClipperLib.Clipper.PointInPolygon(polygons[j][0],polygons[i])!==0)
   throw new Error('Les contours de poche imbriqués, superposés ou qui se touchent ne sont pas pris en charge.');
 }
 const result:Contour[]=[];
 const radius=diameter*scale/2,step=Math.floor(diameter*stepPercent*scale/100);
 if(step<1)throw new Error('La largeur de passe de poche doit être d’au moins 0,001 mm.');
 for(let i=0;i<polygons.length;i++){
  const centers=offset([polygons[i]],-radius,ClipperLib.EndType.etClosedPolygon);
  if(!centers.length)throw new Error(`${contours[i].label} : la fraise est trop grande pour cette poche.`);
  for(const path of concentricPaths(centers,radius,step,contours[i].label)){
   const points=path.map(p=>({x:p.X/scale,y:p.Y/scale}));
   result.push({points:[...points,points[0]],closed:true,label:contours[i].label});
  }
 }
 return result;
}
