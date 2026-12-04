/** Field presence is checked before strict parsing, including malformed markers. */
export function hasGuzhengArrangementContent(value:unknown):boolean{
  const object=(v:unknown):Record<string,unknown>|null=>!!v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
  const p=object(value);if(!p)return false;
  for(const [key,field] of [['revisions','composition'],['branches','working']]){
    const rows=p[key];if(!Array.isArray(rows))continue;
    for(const row of rows){const comp=object(object(row)?.[field]),arr=object(comp?.noteArrangement);
      if(arr&&(Object.hasOwn(arr,'guzhengStrings')||object(arr.request)?.kind==='guzheng'))return true;
    }
  }return false;
}
