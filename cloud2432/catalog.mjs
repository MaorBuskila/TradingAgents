// Registration only. No network or credentials. Live coverage checked separately.
import {createEngine} from '../upstream/dist/engine/factory.js'
import assert from 'node:assert/strict'
const model={provider:'openai-compatible',model:'offline',baseURL:'https://test.invalid/v1',thinking:'none',sampling:{plain:{},thinking:{}}}
let requests=0
const options={model,version:'1.0.4',fetch:async()=>{requests++;throw Error('No access')}}
const free=createEngine(options).offered()
const registered=createEngine({...options,tauricKey:'registration-fixture'}).offered()
assert.equal(requests,0)
assert.equal(free.agents.length,0)
assert.equal(registered.agents.length,4)
assert.equal(registered.skills.length,16)
console.log(registered)
