export interface AlbumPhoto { id:string;caption:string;original_path:string;people:{id:string;name:string}[] }
export interface Album { id:string;title:string;description:string;date_label:string;source_url:string|null;photo_count:number;cover_id:string|null;photos:AlbumPhoto[]|null }
export interface Albums {items:Album[]}
export interface AlbumBootstrap {userId:string;readAt:number;data:Albums|null}
