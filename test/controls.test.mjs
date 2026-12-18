import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function controls(){
  const context={
    document:{querySelectorAll:()=>[],addEventListener(){},getElementById:()=>({addEventListener(){}})},
    setInterval(){},matchMedia:()=>({matches:true})
  };
  for(const file of ['controls','itinerary','expenses']){
    runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),context);
  }
  return context;
}

test('moving a stop preserves the positions of other days, including interleaved entries',()=>{
  const {reorderedStops}=controls();
  const original=['a1','b1','a2','a3','b2'].map(id=>({id,dayId:id[0]}));
  const moved=reorderedStops(original,'a3',0);
  assert.deepEqual(moved.map(p=>p.id),['a3','b1','a1','a2','b2']);
  assert.deepEqual(reorderedStops(moved,'a3',2),original);
  assert.equal(reorderedStops(moved,'a3',-1),moved);
  assert.equal(reorderedStops(moved,'a1',3),moved);
  assert.equal(reorderedStops(moved,'missing',1),moved);
});

test('scroll fade follows overflow, fractional end positions, hiding and reopening',()=>{
  const {updateListFade}=controls();
  let active;
  const list={clientHeight:300,scrollHeight:400,scrollTop:0,
    classList:{toggle(name,on){assert.equal(name,'more-below');active=on}}};
  for(const [height,top,expected] of [[300,0,true],[300,99.75,false],[300,120,false],[300,50,true],[0,0,false],[400,0,false],[300,0,true]]){
    list.clientHeight=height;
    list.scrollTop=top;
    updateListFade(list);
    assert.equal(active,expected);
  }
});

test('completion and undo move the same card without rebuilding other controls or changing the source order',()=>{
  for(const day of [false,true]){
    const ctx=controls();
    const items=['A','B','C'].map((id,i)=>({id,date:'2026-12-1'+i}));
    const list={children:[],insertBefore(row,next){
      this.children.splice(this.children.indexOf(row),1);
      this.children.splice(next?this.children.indexOf(next):this.children.length,0,row);
    }};
    const rows=items.map(({id})=>({id,parentElement:list,classList:{toggle(){}}}));
    list.children=rows.slice();
    ctx.icon=()=>'<svg/>';
    ctx.save=redraw=>assert.equal(redraw,false);
    for(const [index,expected] of [[1,'ACB'],[0,'CBA'],[1,'BCA'],[0,'ABC']]){
      const button={closest:()=>rows[index],setAttribute(){}};
      ctx.completeCard(button,items[index],items,day,false);
      assert.equal(list.children.map(r=>r.id).join(''),expected);
      assert.equal(items.map(r=>r.id).join(''),'ABC');
    }
  }
});
