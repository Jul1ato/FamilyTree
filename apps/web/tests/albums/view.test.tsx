// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,within} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {useState} from "react";
const fixture=vi.hoisted(()=>({refresh:vi.fn(),error:null as unknown,data:{items:[{id:'album',title:'Anniversary',description:'The day after the celebration',date_label:'Photo session: 2011',source_url:'/source',photo_count:2,cover_id:'one',photos:[{id:'one',caption:'Together',original_path:'tree/original.jpg',people:[{id:'person',name:'Relative'}]},{id:'two',caption:'On the beach',original_path:'tree/second.jpg',people:[]}]}]}}));
vi.mock('@/lib/query/provider',()=>({sessionViewSlot:()=>({write:vi.fn()}),useQueryScope:()=>({userId:'user'}),useSessionQuery:()=>({...fixture,refreshing:false}),useSessionViewState:(_name:string,initial:null)=>useState(initial)}));
vi.mock('@/lib/i18n/context',()=>({useLocale:()=>({locale:'en'})}));
import {AlbumsView} from '@/components/albums/AlbumsView';
afterEach(()=>{cleanup();fixture.error=null;vi.clearAllMocks();});
it('keeps shared context, person links and originals together',()=>{render(<AlbumsView treeId="tree" albumId="album"/>);fireEvent.click(screen.getByRole('button',{name:'Together'}));expect(screen.getByRole('link',{name:'Relative'}).getAttribute('href')).toBe('/t/tree/persons/person');const dialog=screen.getByRole('dialog');expect(within(dialog).getByRole('link',{name:'Open original photo'}).getAttribute('href')).toBe('/api/record-scans/tree/original.jpg');fireEvent.click(within(dialog).getByRole('button',{name:'Next'}));expect(within(dialog).getByText('On the beach')).toBeTruthy();fireEvent.click(within(dialog).getByRole('button',{name:'Close'}));expect(screen.queryByRole('dialog')).toBeNull();});
it('retains loaded photos on failed refresh and retries',()=>{fixture.error=new Error('offline');render(<AlbumsView treeId="tree" albumId="album"/>);expect(screen.getByRole('alert')).toBeTruthy();expect(screen.getByText('Together')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Refresh'}));expect(fixture.refresh).toHaveBeenCalled();});
it('refreshes on focus and reconnect',()=>{render(<AlbumsView treeId="tree"/>);fireEvent(window,new Event('focus'));fireEvent(window,new Event('online'));expect(fixture.refresh).toHaveBeenCalledTimes(2);});
it('keeps event context available without pushing photos below a long research block',()=>{
 render(<AlbumsView treeId="tree" albumId="album"/>);
 expect(screen.queryByText('The day after the celebration')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'About this album'}));
 expect(screen.getByText('The day after the celebration')).toBeTruthy();
 expect(screen.getByRole('link',{name:/View source/}).getAttribute('href')).toBe('/source');
});
