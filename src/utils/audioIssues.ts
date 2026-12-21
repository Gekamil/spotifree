export function audioIssue(message:string) {
  try {
    const recent=recentIssues();
    const time=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
    sessionStorage.setItem('spotifree_audio_issues',JSON.stringify([time+' · '+message,...recent].slice(0,8)));
  } catch { /* The player also works without storage. */ }
}
export function recentIssues():string[]{
  try {
    const list=JSON.parse(sessionStorage.getItem('spotifree_audio_issues')||'[]');
    return Array.isArray(list)?list.filter(x=>typeof x==='string'):[];
  } catch {return [];}
}
