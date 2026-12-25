import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chartWindow,ma,colors} from '../app/chartWindow.ts'

const bars=Array.from({length:500},(_,i)=>({
 day:new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10),
 open:i+1,close:i+2,high:i+3,low:i+.5
}))

test('MA periods and colors stay paired',()=>{
 assert.deepEqual(ma,[20,50,100,200])
 assert.deepEqual(colors,['#ffffff','#45d477','#ffa63e','#ff5252'])
})
for(const span of [20,60,200,500])test('last '+span+' sessions use all preceding prices, never future ones',()=>{
 const {visible,series,canCandle}=chartWindow(bars,span)
 assert.equal(canCandle,true)
 assert.deepEqual(visible,bars.slice(-span))
 for(const [k,p] of [1,...ma].entries())for(let i=0;i<span;i++){
   const end=bars.length-span+i+1
   assert.equal(series[k][i],end<p?null:bars.slice(end-p,end).reduce((s,b)=>s+b.close,0)/p)
 }
})
test('short and flat histories are not padded',()=>{
 assert.equal(chartWindow([],500).canCandle,false)
 const flat=Array.from({length:20},()=>({open:5,high:5,low:5,close:5}))
 const {visible,series,canCandle}=chartWindow(flat,500)
 assert.equal(visible.length,20)
 assert.equal(canCandle,true)
 assert.equal(series[1][18],null)
 assert.equal(series[1][19],5)
 assert.equal(series[4][19],null)
})
test('invalid OHLC disables candles only for affected windows, close prices remain intact',()=>{
 for(const patch of [{high:0},{open:NaN},{low:12},{low:undefined},{high:Infinity}]){
   const input=[{...bars[0],...patch},...bars.slice(1)]
   assert.equal(chartWindow(input,500).canCandle,false)
   assert.equal(chartWindow(input,20).canCandle,true)
   assert.equal(chartWindow(input,500).series[0][0],2)
 }
})
