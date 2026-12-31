// Minimal DOM harness, no layout claims. Executes only the repository UI.
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
export async function checkUI(url){
  class Element{
    children=[]
    append(e){this.children.push(e)}
    add(e){this.append(e);if(this.children.length===1)this.value=e.value}
    replaceChildren(){this.children=[]}
    dataset={}
    style={}
    setAttribute(k,v){this[k]=v}
    focus(){}
    querySelector(){return send}
    reset(){nodes.question.value=''}
  }
  const send=new Element(),form=new Element(),nodes={}
  const document={getElementById:k=>nodes[k]??=new Element(),createElement:()=>new Element(),querySelector:()=>form}
  const html=await (await fetch(url)).text()
  await runInNewContext(html.split('<script>')[1].split('</script>')[0],{
    document,Option:class{constructor(_,value){this.value=value}},fetch:(path,init)=>fetch(url+path,init)
  })
  assert.equal(nodes.symbol.children.length,50)
  for(const opt of nodes.symbol.children){
    nodes.symbol.value=opt.value
    nodes.symbol.onchange()
    assert(nodes.title.textContent.endsWith(opt.value))
    assert(nodes.history.children.length>=2)
    nodes.question.value='מה מצב הממוצעים ו־RSI?'
    await form.onsubmit({preventDefault(){}})
    assert(nodes.status.textContent.includes('התקבלה'))
    assert(!nodes.error.textContent)
  }
}
