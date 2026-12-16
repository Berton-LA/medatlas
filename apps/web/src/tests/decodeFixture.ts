import {vi,expect} from 'vitest'
import * as pixels from '../engines/examPixels'

// In jsdom the source image no longer lives in the rendered tree. Resolve
// its decoder separately from the visible, sanitized preview.
let release:()=>void
export function detachedDecoder(){
 vi.stubGlobal('Image',function(){
  const im=document.createElement('img')
  Object.defineProperties(im,{naturalWidth:{value:100},naturalHeight:{value:60}})
  im.decode=()=>new Promise<void>(resolve=>{release=resolve})
  return im
 })
 vi.spyOn(pixels,'raster').mockResolvedValue(new Blob(['masked pixels']))
}
export function decodedFixture(img:HTMLImageElement){
 expect(img.hasAttribute('src')).toBe(false)
 release()
}
