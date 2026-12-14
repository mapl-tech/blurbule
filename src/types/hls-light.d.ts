// hls.js ships its smaller build (no alternate audio, subtitles or DRM, none of which our videos use) without types of
// its own: it has the same API as the full build.
declare module "hls.js/light" {
  import Hls from "hls.js";
  export * from "hls.js";
  export default Hls;
}
