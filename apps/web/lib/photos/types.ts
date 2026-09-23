export interface GalleryItem {
  id: string;
  personId: string | null;
  name: string;
  src: string;
  preview: string | null;
  caption: string;
  date: string;
  album?: { id: string; title: string } | null;
  people?: { id: string; name: string }[];
  original?: string;
}
export interface PhotoLibrary { items: GalleryItem[]; total: number }
export interface PhotoBootstrap { userId: string; readAt: number; data: PhotoLibrary | null }
