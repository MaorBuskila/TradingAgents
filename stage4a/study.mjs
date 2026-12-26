// Only transform a private copy of the reviewed Study component. No browser fetches.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
export function bindStudy(source) {
  assert.equal(createHash('sha256').update(source.trimEnd()+'\n').digest('hex'),PIN,'review changed Study before binding')
  return source.replace("import StockReview from './StockReview'", "import DailyReview, {type DailyData} from './DailyReview'")
    .replace('function Study(){','function Study({daily}:{daily?:DailyData}={}){')
    .replace('<StockReview key=', '<DailyReview daily={daily} key=')
}
const PIN='99fefc3430e70ebd185a23fd9a743f32ca653b5b6924118182f152710e4d3012'
