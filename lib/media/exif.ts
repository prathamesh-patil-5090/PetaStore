import exifr from "exifr";

export type MediaExif = {
  make?: string;
  model?: string;
  dateTimeOriginal?: string;
  latitude?: number;
  longitude?: number;
  orientation?: number;
};

export async function readMediaExif(file: Blob): Promise<MediaExif | null> {
  const parsed = await exifr.parse(file, {
    pick: [
      "Make",
      "Model",
      "DateTimeOriginal",
      "latitude",
      "longitude",
      "Orientation",
    ],
  });

  if (!parsed) {
    return null;
  }

  return {
    make: parsed.Make,
    model: parsed.Model,
    dateTimeOriginal:
      parsed.DateTimeOriginal instanceof Date
        ? parsed.DateTimeOriginal.toISOString()
        : parsed.DateTimeOriginal,
    latitude: parsed.latitude,
    longitude: parsed.longitude,
    orientation: parsed.Orientation,
  };
}
