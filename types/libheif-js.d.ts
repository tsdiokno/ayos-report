/**
 * Minimal ambient types for the one `libheif-js` entry point we import.
 *
 * The package ships no `exports` map and its default `main` resolves to the
 * multi-megabyte asm.js build, so `lib/photoDecode.ts` imports the explicit
 * browser bundle subpath (`libheif-wasm/libheif-bundle.js`, wasm inlined as
 * base64) whose own types are not exported.
 */
declare module 'libheif-js/wasm-bundle' {
  export interface HeifImage {
    /** Display width, after libheif applies the container's `irot`/`imir` transform. */
    get_width(): number;
    get_height(): number;
    /**
     * Decodes the image into the supplied `ImageData` (RGBA) and invokes the
     * callback with the same object on success, or `null` on failure.
     */
    display(imageData: ImageData, callback: (result: ImageData | null) => void): void;
    free?: () => void;
  }

  export interface HeifDecoderInstance {
    /** Returns the top-level images; an empty array when the bytes are not decodable. */
    decode(data: Uint8Array): HeifImage[];
  }

  export interface LibheifModule {
    HeifDecoder: new () => HeifDecoderInstance;
  }

  const libheif: LibheifModule;
  export default libheif;
}
