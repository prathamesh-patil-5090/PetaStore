export type MediaVisibility = "aes-256" | "tg-public";

export type DemoMediaItem = {
  id: string;
  filename: string;
  sizeLabel: string;
  sizeBytes: number;
  src: string;
  alt: string;
  visibility: MediaVisibility;
  duration?: string;
  imageClassName: string;
  colSpanClassName: string;
  section: "recent" | "december";
  isLargeVideo?: boolean;
  tags: string[];
};

export const DEMO_MEDIA: DemoMediaItem[] = [
  {
    id: "dsc-4910",
    filename: "DSC_4910_RAW.dng",
    sizeLabel: "64.2 MB",
    sizeBytes: 64_200_000,
    src: "/demo/dsc-4910.jpg",
    alt: "Jagged snow-capped alpine peaks at blue hour dusk",
    visibility: "aes-256",
    imageClassName: "h-64",
    colSpanClassName: "col-span-12 md:col-span-5",
    section: "recent",
    tags: ["alpine", "raw"],
  },
  {
    id: "atrium-walk",
    filename: "Atrium_Walk_4K.mp4",
    sizeLabel: "1.4 GB",
    sizeBytes: 1_400_000_000,
    src: "/demo/atrium-walk.jpg",
    alt: "Brutalist concrete museum atrium with skylight shadows",
    visibility: "tg-public",
    duration: "04:18",
    imageClassName: "h-64",
    colSpanClassName: "col-span-12 sm:col-span-6 md:col-span-3",
    section: "recent",
    tags: ["video", "architecture"],
  },
  {
    id: "shinjuku-35mm",
    filename: "Shinjuku_35mm_09.raf",
    sizeLabel: "52.8 MB",
    sizeBytes: 52_800_000,
    src: "/demo/shinjuku-35mm.jpg",
    alt: "Rainy Tokyo street at night reflecting neon lights",
    visibility: "aes-256",
    imageClassName: "h-64",
    colSpanClassName: "col-span-12 sm:col-span-6 md:col-span-4",
    section: "recent",
    tags: ["night", "tokyo"],
  },
  {
    id: "vik-coastline",
    filename: "Vik_Coastline_ProRes.mov",
    sizeLabel: "4.82 GB",
    sizeBytes: 4_820_000_000,
    src: "/demo/vik-coastline.jpg",
    alt: "Aerial drone view of black volcanic sand beach in Iceland",
    visibility: "aes-256",
    duration: "18:42",
    imageClassName: "h-60",
    colSpanClassName: "col-span-12 md:col-span-6",
    section: "december",
    isLargeVideo: true,
    tags: ["drone", "iceland"],
  },
  {
    id: "namib-ridge",
    filename: "Namib_Ridge_04.jpg",
    sizeLabel: "18.4 MB",
    sizeBytes: 18_400_000,
    src: "/demo/namib-ridge.jpg",
    alt: "Wind-sculpted desert sand dunes at golden hour",
    visibility: "tg-public",
    imageClassName: "h-60",
    colSpanClassName: "col-span-12 sm:col-span-6 md:col-span-3",
    section: "december",
    tags: ["desert"],
  },
  {
    id: "rack-telemetry",
    filename: "Rack_Telemetry_Clip.mp4",
    sizeLabel: "312 MB",
    sizeBytes: 312_000_000,
    src: "/demo/rack-telemetry.jpg",
    alt: "Fiber-optic network switch blades with status LEDs",
    visibility: "aes-256",
    duration: "01:12",
    imageClassName: "h-60",
    colSpanClassName: "col-span-12 sm:col-span-6 md:col-span-3",
    section: "december",
    tags: ["video", "network"],
  },
  {
    id: "olympic-mist",
    filename: "Olympic_Mist_120.arw",
    sizeLabel: "78.5 MB",
    sizeBytes: 78_500_000,
    src: "/demo/olympic-mist.jpg",
    alt: "Pacific Northwest cedar forest in morning fog",
    visibility: "aes-256",
    imageClassName: "h-56",
    colSpanClassName: "col-span-12 md:col-span-4",
    section: "december",
    tags: ["forest"],
  },
  {
    id: "leica-m11",
    filename: "Leica_M11_Setup.png",
    sizeLabel: "22.1 MB",
    sizeBytes: 22_100_000,
    src: "/demo/leica-m11.jpg",
    alt: "Matte black rangefinder camera and prime lens on slate",
    visibility: "tg-public",
    imageClassName: "h-56",
    colSpanClassName: "col-span-12 md:col-span-4",
    section: "december",
    tags: ["camera"],
  },
  {
    id: "dolomites-master",
    filename: "Dolomites_Master_8K.mkv",
    sizeLabel: "9.40 GB",
    sizeBytes: 9_400_000_000,
    src: "/demo/dolomites-master.jpg",
    alt: "Alpine ridge timelapse master render",
    visibility: "aes-256",
    duration: "01:24:05",
    imageClassName: "h-56",
    colSpanClassName: "col-span-12 md:col-span-4",
    section: "december",
    isLargeVideo: true,
    tags: ["timelapse", "8k"],
  },
];
