import {navigate} from "wouter/use-browser-location";
import {it,expect,vi,afterEach} from 'vitest';
import {render,screen,fireEvent,waitFor,act,cleanup} from '@testing-library/react';
import {AdminLayout} from '@/components/AdminLayout';
import ObservabilityAdmin from '@/pages/ObservabilityAdmin';
const auth={id:'fixture',email:'admin@example.com',displayName:'Admin',isAdmin:true};
const stats={totalSessions:0,uniqueVisitors:0,totalAIRequests:0,successfulAIRequests:0,failedAIRequests:0,totalEvents:0,totalErrors:0,averageAIDuration:0,averageQualityScore:0,sessionsToday:0,aiRequestsToday:0,sessionsLast7Days:0,aiRequestsLast7Days:0};
afterEach(()=>{cleanup();vi.unstubAllGlobals();window.history.replaceState({},'', '/');});
it.each(['/observability-admin','/ai-usage-admin','/feedback-admin','/settings-admin'])('keeps all admin sections reachable and marks the current page at %s',path=>{
 window.history.replaceState({},'',path);
 render(<AdminLayout title="Test admin" description="Test"><p>Content</p></AdminLayout>);
 const nav=screen.getByRole('navigation',{name:'Admin sections'});
 const links=nav.querySelectorAll('a');expect(links).toHaveLength(4);
 expect(nav.querySelector('[aria-current="page"]')).toHaveAttribute('href',path);
 expect(screen.getByRole('link',{name:'Designer'})).toHaveAttribute('href','/');
});
it('opens a bookmarked request view and preserves its time range while navigating tabs',async()=>{
 window.history.replaceState({},'','/observability-admin?view=ai-logs&days=90');
 vi.stubGlobal('fetch',vi.fn(async (url:string)=>new Response(JSON.stringify(url==='/auth/user'?auth:url.includes('/stats')?stats:url.includes('error-breakdown')?{byType:[],topMessages:[]}:url.includes('ai-breakdown')?{}:url.includes('session-metrics')?null:[]),{status:200})));
 render(<ObservabilityAdmin/>);
 expect(await screen.findByRole('tab',{name:'AI requests'})).toHaveAttribute('aria-selected','true');
 fireEvent.mouseDown(screen.getByRole('tab',{name:'Errors'}),{button:0,ctrlKey:false});
 await waitFor(()=>expect(window.location.search).toBe('?view=errors&days=90'));
 expect(screen.getByRole('tab',{name:'Errors'})).toHaveAttribute('aria-selected','true');
 expect(screen.queryByRole('button',{name:/cleanup|delete/i})).not.toBeInTheDocument();
});

it.each([false,true])('keeps the latest range and loading state when responses finish out of order (old first=%s)',async oldFirst=>{
 window.history.replaceState({},'', '/observability-admin?view=top-events');
 const pending=new Map<string,(response:Response)=>void>();
 vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
  if(url.includes('/top-events?days=90') || url.includes('/top-events?days=7'))return new Promise<Response>(resolve=>pending.set(url.includes('days=90')?'90':'7',resolve));
  return new Response(JSON.stringify(url==='/auth/user'?auth:url.includes('/stats')?stats:url.includes('error-breakdown')?{byType:[],topMessages:[]}:url.includes('ai-breakdown')?{}:url.includes('session-metrics')?null:[]),{status:200});
 }));
 render(<ObservabilityAdmin/>);
 await screen.findByRole('tab',{name:'Events'});
 act(()=>navigate('/observability-admin?view=top-events&days=90'));
 await waitFor(()=>expect(pending.has('90')).toBe(true));
 act(()=>navigate('/observability-admin?view=top-events&days=7'));
 await waitFor(()=>expect(pending.has('7')).toBe(true));
 const finish=async(days:string)=>act(async()=>pending.get(days)!(new Response(JSON.stringify([{type:'test',name:days==='7'?'Seven-day event':'Older range event',count:1,uniqueVisitors:1}]),{status:200})));
 if(oldFirst){await finish('90');expect(screen.getByRole('button',{name:'Refresh'})).toBeDisabled();}
 await finish('7');expect(await screen.findByText('Seven-day event')).toBeInTheDocument();
 if(!oldFirst)await finish('90');
 expect(screen.queryByText('Older range event')).not.toBeInTheDocument();
 expect(window.location.search).toBe('?view=top-events&days=7');
 expect(screen.getByRole('button',{name:'Refresh'})).toBeEnabled();
});
