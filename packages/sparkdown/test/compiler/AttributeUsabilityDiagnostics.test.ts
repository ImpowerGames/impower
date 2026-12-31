import { expect, it } from "vitest";
import { buildAttributeVocabulary, diagnoseRareAttributeOptions, evaluateAttributeVisibility } from "../../src/attributes";
import { createRasterImageDefinitions } from "../../src/attributes/rasterSource";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";

it("hides a group with no resting choice and shows it once selected, with no diagnostic", () => {
 const v=buildAttributeVocabulary([{key:"shown",name:"details"},{key:"a",parent:"shown",name:"face.happy"},{key:"hidden",name:"hat.on"},{key:"b",parent:"hidden",name:"face.sad"}]);
 const result=evaluateAttributeVisibility(v,{});
 expect(result.visible["a"]).toBe(false);
 expect(result.diagnostics).toEqual([]);
 const selected=evaluateAttributeVisibility(v,{face:"happy"});
 expect(selected.visible["a"]).toBe(true);
 expect(selected.diagnostics).toEqual([]);
});
it("warns about corroborated close spellings rather than every one-off option",()=>{
 const v=buildAttributeVocabulary([{key:"a",name:"face.angry"},{key:"b",name:"face.angry"},{key:"c",name:"face.angyr"},{key:"d",name:"face.surprised"},{key:"e",name:"hat.on"}]);
 const diagnostics=diagnoseRareAttributeOptions([v]);
 expect(diagnostics).toEqual([expect.objectContaining({group:"face",layer:"face.angyr",path:"c"})]);
 expect(diagnostics[0]!.report).toMatchObject({code:"rare-attribute-option",values:{option:"face.angyr",option_similar:"face.angry",layer_count:2}});
});
const raster=(name:string)=>({uri:"file:///project/assets/mia/"+name,type:"image" as const,name,ext:"png",src:"/"+name});
it("reports unnumbered siblings only in recognized raster folders",()=>{
 expect(createRasterImageDefinitions([raster("body.png")]).diagnostics).toEqual([]);
 expect(createRasterImageDefinitions([raster("90 body.png"),raster("face.png")]).diagnostics).toEqual([expect.objectContaining({uri:raster("face.png").uri,folder:"mia",report:expect.objectContaining({code:"unnumbered-raster-file",values:{file:"face.png",portrait:"mia"}})})]);
});
const compile=(text:string,files:any[])=>{const uri="file:///project/main.sd";const c=new SparkdownCompiler();c.configure({files:[{uri,type:"script",name:"main",ext:"sd",version:1,languageId:"sparkdown",text},...files]});return c.compile({textDocument:{uri}}).program;};
const message=(d:any)=>typeof d.message==="string"?d.message:d.message.value;
it("routes unused artwork warnings once to the asset with unique hierarchy paths",()=>{
 const uri="file:///project/assets/mia.svg";
 const p=compile("",[{uri,type:"image",name:"mia",ext:"svg",data:'<svg><g data-name="face.happy default"/><g data-name="face.sad default"/></svg>'}]);
 expect(p.diagnostics?.[uri]?.filter(d=>d.code==="conflicting-artwork-folder-defaults")).toHaveLength(1);
 expect(p.diagnostics?.["file:///project/main.sd"]??[]).not.toEqual(expect.arrayContaining([expect.objectContaining({code:expect.stringMatching(/^conflicting-(?:artwork-)?folder-defaults$/)})]));
});
it("suppresses automatic raster naming warnings for explicit layered image overrides",()=>{
 const files=[raster("90 body.png"),raster("face.png")];
 expect(compile("",files).diagnostics?.[files[1]!.uri]?.some(d=>d.code==="unnumbered-raster-file"&&d.data.values.file==="face.png")).toBe(true);
 expect(compile('define layeredimage.mia {\n assets = {}\n}\n',files).diagnostics?.[files[1]!.uri]?.some(d=>d.code==="unnumbered-raster-file"&&d.data.values.file==="face.png")).not.toBe(true);
});

it("keeps selection warnings at the script and links their source artwork",()=>{
 const uri="file:///project/assets/mia.svg";
 const p=compile("[[mia:face.unknown]]",[{uri,type:"image",name:"mia",ext:"svg",data:'<svg><g data-name="face.happy default"/></svg>'}]);
 const d=p.diagnostics?.["file:///project/main.sd"]?.find(d=>message(d).includes('face.unknown'));
 expect(d?.relatedInformation).toEqual(expect.arrayContaining([expect.objectContaining({location:expect.objectContaining({uri})})]));
});

it("disambiguates duplicate layer labels in static diagnostics",()=>{
 const v=buildAttributeVocabulary([{key:"left",name:"same"},{key:"a",parent:"left",name:"face..bad"},{key:"right",name:"same"},{key:"b",parent:"right",name:"face..bad"}]);
 expect(v.diagnostics.filter(d=>d.layer==="face..bad").map(d=>d.path)).toEqual(["a","b"]);
});
