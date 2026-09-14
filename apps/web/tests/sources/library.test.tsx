// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
vi.mock("@/lib/i18n/context",()=>({useLocale:()=>({locale:"en"})}));
vi.mock("next/navigation",()=>({useRouter:()=>({push:vi.fn()})}));
vi.mock("next/link",()=>({default:({children,prefetch:_prefetch,...props}:React.ComponentProps<"a"> & {prefetch?:boolean})=><a {...props}>{children}</a>}));
import { SourcesWorkspace,SourceDetails } from "@/components/sources/SourcesWorkspace";
import { parseSourceSearch,sourceOpenUrl,sourcePreview,type LibrarySource,type SourceLibrary } from "@/lib/sources/library";
const tree="aaaaaaaa-bbbb-4bbb-8bbb-aaaaaaaaaaaa";
const source:LibrarySource={id:"source",title:"Ruben’s assignment",citation:"Family research, pp. 8–9",url:"https://example.com/original.pdf#page=8",kind:"documents",storagePath:`${tree}/original.pdf`,mime:"application/pdf",peopleCount:10,people:[{id:"person",name:"Baukje Mulder",citation:"p. 8: birth date differs."}]};
const data:SourceLibrary={items:[source],page:1,pageSize:36,total:1,peoplePage:1,peoplePageSize:12};
afterEach(cleanup);
it("shows a shared source once, with a link to its detail page",()=>{
 render(<SourcesWorkspace treeId={tree} data={data} failed={false} query="" kind="all" page={1}/>);
 expect(screen.getAllByRole("heading",{name:"Ruben’s assignment"})).toHaveLength(1);
 expect(screen.getByRole("link",{name:/Ruben’s assignment/}).getAttribute("href")).toBe(`/t/${tree}/sources/source`);
 expect(screen.getByText("Linked relatives: 10")).toBeTruthy();
});
it("opens the original and the linked relative from source details",()=>{
 render(<SourceDetails treeId={tree} sourceId="source" data={data} failed={false}/>);
 expect(screen.getByRole("link",{name:/Open original/}).getAttribute("href")).toBe(source.url);
 expect(screen.getByRole("link",{name:"Baukje Mulder"}).getAttribute("href")).toBe(`/t/${tree}/tree/person`);
 expect(screen.getByText("p. 8: birth date differs.")).toBeTruthy();
});
it("preserves search and filter when paginating",()=>{
 render(<SourcesWorkspace treeId={tree} data={{...data,total:80}} failed={false} query="Baukje Mulder" kind="documents" page={1}/>);
 const url=new URL(screen.getByRole("link",{name:"Next"}).getAttribute("href")!,"https://example.com");
 expect(Object.fromEntries(url.searchParams)).toEqual({page:"2",kind:"documents",q:"Baukje Mulder"});
});
it("does not preview external images or open unsafe references",()=>{
 const unsafe={...source,url:"javascript:alert(1)",storagePath:null,mime:null,kind:"references" as const};
 expect(sourceOpenUrl(unsafe,tree)).toBeNull();
 expect(sourcePreview({...source,url:"https://external.example/image.jpg",storagePath:null,mime:"image/jpeg"},tree)).toBeNull();
 expect(sourcePreview({...source,storagePath:`${tree}/../other.jpg`,mime:"image/jpeg"},tree)).toBeNull();
 render(<SourceDetails treeId={tree} sourceId="source" data={{...data,items:[unsafe]}} failed={false}/>);
 expect(screen.queryByRole("link",{name:/Open original/})).toBeNull();
 expect(screen.getByText("No document or link attached yet")).toBeTruthy();
});
it("supports trusted image previews and bounds incoming query parameters",()=>{
 expect(sourcePreview({...source,storagePath:`${tree}/image.jpg`,mime:"image/jpeg"},tree)).toBe(`/api/record-scans/${tree}/image.jpg`);
 expect(parseSourceSearch({q:"  test ",kind:"invalid",page:"-3",peoplePage:"9999999999"})).toEqual({query:"test",kind:"all",page:1,peoplePage:100000});
});

it("uses a sized private preview and keeps original navigation available on image failure",()=>{
 render(<SourceDetails treeId={tree} sourceId="source" data={{...data,items:[{...source,mime:"image/jpeg",storagePath:`${tree}/scan.jpg`}]}} failed={false}/>);
 const image=screen.getByRole("img");expect(image.getAttribute("src")).toBe(`/api/record-scans/${tree}/scan.jpg?thumbnail=1`);
 fireEvent.error(image);expect(screen.queryByRole("img")).toBeNull();expect(screen.getByRole("link",{name:/Open original/}).getAttribute("href")).toBe(source.url);
});
