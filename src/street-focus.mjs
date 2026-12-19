// The geometry map's blue channel stores height. Sky and garden end at .30,
// paving starts at .44 and all the shop fronts sit closer than the paving.
const GARDEN = 76, STREET = 110;

// Reuse the geometry readback as the distant layer. Mask the buildings out
// *before* filtering so dark roof tiles cannot smear into the sky. The alpha
// left on the full-resolution layer controls the amount of original detail.
export function splitStreet({data, width, height}, far) {
 const luma = new Uint8Array(width * height);
 for (let i=0, p=0; i<luma.length; i++, p+=4) {
  luma[i] = (77*data[p] + 150*data[p+1] + 29*data[p+2]) >> 8;
  if (!far) continue;
  const depth = far[p+2];
  if (depth >= STREET) {
   far[p+3] = 0;
   continue;
  }
  far[p] = data[p];
  far[p+1] = data[p+1];
  far[p+2] = data[p+2];
  far[p+3] = 255;
  const distance = Math.min(1, (STREET-depth)/(STREET-GARDEN));
  data[p+3] = 255 * (1 - distance * (.96 - depth*.0026));
 }
 // Combine fine outlines with broader relief on masonry and timber. Limit
 // the luminance correction to keep light trim and dark frames halo-free.
 for (let y=2; y<height-2; y++) {
  for (let i=y*width+2, end=i+width-4; i<end; i++) {
   const p = i*4;
   if (data[p+3] < 255) continue;
   const fine = luma[i] - (luma[i-1]+luma[i+1]+luma[i-width]+luma[i+width]) * .25;
   const relief = luma[i] - (luma[i-2]+luma[i+2]+luma[i-2*width]+luma[i+2*width]) * .25;
   const gain = Math.max(-17, Math.min(17, fine*.7 + relief*.25)) + (luma[i]-134)*.075;
   data[p] += gain;
   data[p+1] += gain;
   data[p+2] += gain;
  }
 }
}

// Both renderers cache this once at the painting's native resolution, before
// adding people, seasonal decorations or lighting. Only the scenery is shrunk.
export function prepareStreet(background, geometry, paintDetails) {
 const layer = document.createElement('canvas');
 const w = layer.width = background.naturalWidth, h = layer.height = background.naturalHeight;
 const g = layer.getContext('2d', {willReadFrequently:true});
 if (!g) return null;
 let far;
 if (geometry?.naturalWidth) {
  g.drawImage(geometry, 0, 0, w, h);
  far = g.getImageData(0, 0, w, h);
 }
 // Decode directly into the CPU canvas. Reading from the displayed canvas
 // would force a synchronous GPU readback while the first frame is loading.
 g.drawImage(background, 0, 0);
 g.save();
 g.imageSmoothingQuality = 'high';
 paintDetails(g);
 g.restore();
 const street = g.getImageData(0, 0, w, h);
 splitStreet(street, far?.data);
 if (!far) {
  g.putImageData(street, 0, 0);
  return layer;
 }
 const small = document.createElement('canvas');
 small.width = Math.max(1, Math.round(w/4));
 small.height = Math.max(1, Math.round(h/4));
 const tmp = small.getContext('2d', {willReadFrequently:true});
 if (!tmp) return null;
 tmp.imageSmoothingQuality = 'high';
 g.putImageData(far, 0, 0);
 tmp.drawImage(layer, 0, 0, small.width, small.height);
 g.putImageData(street, 0, 0);
 g.globalCompositeOperation = 'destination-over';
 g.drawImage(small, 0, 0, w, h);
 // Where a sample partly covered a silhouette, fill the gap with the original.
 g.drawImage(background, 0, 0);
 return layer;
}
