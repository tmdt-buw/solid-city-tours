// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import GoogleHealthConnection from './GoogleHealthConnection';

vi.mock('./googleHealthPodAccess',()=>({
  configuredHealthWorkerWebId:()=>'https://pod.invalid/worker/profile/card#me',
  hasHealthWorkerAccess:async()=>true,
  grantHealthWorkerAccess:vi.fn(),revokeHealthWorkerAccess:vi.fn(),
}));
(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
it('leaves a manually paused import and its schedule untouched when opening City Tours',async()=>{
  const changes:Array<{action:string,changes?:{enabled?:boolean,schedule?:{seconds:number}}}>=[];
  let enabled = false;
  const fetcher: typeof fetch = async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/google-health/status')) return Response.json({connected:true});
    if (init?.method==='POST') { const data=JSON.parse(String(init.body));changes.push(data);if(data.action==='update')enabled=data.changes.enabled;return Response.json({});}
    return Response.json({imports:[{id:'sample-health-import',provider:'personal-google-health',activated:true,enabled}]});
  };
  const root=createRoot(document.createElement('div'));
  try{
    await act(async()=>root.render(createElement(GoogleHealthConnection,{webId:'https://pod.invalid/person/profile/card#me',fetcher,language:'en',backgroundOnly:true})));
    expect(changes).toEqual([]);
    expect(enabled).toBe(false);
  }finally{act(()=>root.unmount());}
});
