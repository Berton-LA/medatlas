import * as ort from 'onnxruntime-web/wasm'

// Worker lifetime is bounded by the gallery batch. No file names, labels,
// storage credentials or reference libraries are sent to this thread.
let session:ort.InferenceSession|undefined
self.onmessage=async({data}:{data:{blob?:Blob;wasm?:Blob;pixels:Float32Array}})=>{
 try{
  if(!session){
   if(!data.blob||!data.wasm)throw Error('missing weights')
   ort.env.wasm.numThreads=1
   ort.env.wasm.wasmBinary=await data.wasm.arrayBuffer()
   session=await ort.InferenceSession.create(new Uint8Array(await data.blob.arrayBuffer()),{executionProviders:['wasm']})
  }
  const t=new ort.Tensor('float32',data.pixels,[1,3,224,224])
  try{
   const y=await session.run({pixel_values:t})
   try{
    const output=(y.last_hidden_state.data as Float32Array).slice()
    self.postMessage(output,{transfer:[output.buffer]})
   }finally{Object.values(y).forEach(v=>v.dispose())}
  }finally{t.dispose()}
 }catch{self.postMessage(null)}
}
