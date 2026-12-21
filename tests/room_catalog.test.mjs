import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { mergeSongs } from '../api/_lib/catalogSongs.js';
import { libraryPage,roomTrack } from '../src/services/roomLibrary.ts';

const row={title:'Todo El Barrio',artist:'Alma Del Tajo • Todo El Barrio • 2:37',durationSec:157,type:'MUSIC_VIDEO_TYPE_ATV',videoId:'pKNOCROQOLI'};
const wrong={id:'dz-1',name:'Todo el Barrio',artists:[{name:'Otro'}]};
for(const query of ['Alma del Tajo','alma del tajo todo el barrio','Todo el Barrio Alma del Tajo']){
  test('catalog: '+query,()=>{
    const songs=[wrong],artists=[];
    mergeSongs(query,songs,artists,[row,row,{...row,videoId:'ABCDEFGHIJK',type:'MUSIC_VIDEO_TYPE_OMV'}]);
    assert.equal(songs.length,2);
    assert.equal(songs[0].artists[0].name,'Alma Del Tajo');
    assert.equal(songs[0].duration_ms,157000);
    assert.equal(songs[0].id,'yt-pKNOCROQOLI');
    if(query==='Alma del Tajo') assert.equal(artists[0].name,'Alma Del Tajo');
  });
}
test('normalizes accents, keeps the catalog id, discards unrelated songs',()=>{
  const existing={id:'abc',name:'Música',artists:[{name:'Artista'}]};
  const songs=[wrong,existing];
  mergeSongs('artista musica',songs,[],[row,{...row,artist:'Artista • Álbum',title:'Musica'}]);
  assert.deepEqual(songs,[existing,wrong]);
});
const track={id:'dz-55',name:'Calle',artists:[{name:'A'}],duration_ms:120000,secret:'never send'};
const list={id:'pl',name:'Playlist',tracks:{items:[track,{...track,id:'local-42'}],total:2}};
test('library shares only opted-in metadata, never files, private playlists or user fields',()=>{
  assert.equal(libraryPage([list],[],false,'pl',0).songs.length,0);
  assert.equal(libraryPage([list,{...list,id:'priv',public:false}],[],true,'',0).lists.length,1);
  const items=libraryPage([list],[],true,'pl',0).songs;
  assert.equal(items.length,1);
  assert.equal(items[0].secret,undefined);
  assert.equal(libraryPage([],Array(21).fill(track),false,'@queue',20).songs.length,1);
});
test('host and guest exchange, revoke and reject delayed library pages without replacing guest playlists',()=>{
  const raw=readFileSync('src/services/sharedSessionService.ts','utf8');
  const src=raw.slice(raw.indexOf('let libraryRequest='),raw.indexOf('function handleIncomingP2PAsHost'));
  const api=new Function('useSharedSessionStore','useSpotifyDataStore','usePlayerStore','hostConnection','guestConnections','roomMembers','libraryPage','roomTrack',stripTypeScriptTypes(src.replaceAll('export function','function'))+';return {requestLibrary,answerLibrary,shareRoomLibrary,receiveLibrary}');
  const make=(isHost)=>{const s={isInSession:true,isHost,libraryViewMode:'host',sharingLibrary:false};return {getState:()=>s,setState:v=>Object.assign(s,v)}};
  const host=make(true),guest=make(false),personal=[{name:'Personal'}];
  const player={getState:()=>({queue:[track]})};
  const channel={open:true,send:d=>client.receiveLibrary(d)};
  const server=api(host,{getState:()=>({playlists:[list]})},player,null,[channel],new Set([channel]),libraryPage,roomTrack);
  const client=api(guest,{getState:()=>({playlists:personal})},player,{open:true,send:d=>server.answerLibrary(d,channel)},[],new Set(),libraryPage,roomTrack);
  server.shareRoomLibrary(true);
  assert.equal(guest.getState().hostPage.lists[0].name,list.name);
  client.requestLibrary('pl');
  const prev=guest.getState().hostPage;
  assert.equal(prev.songs[0].id,track.id);
  server.shareRoomLibrary(false);
  client.receiveLibrary({request:2,page:prev});
  assert.equal(guest.getState().hostPage.lists.length,0);
  guest.setState({libraryViewMode:'my',hostPage:null});
  server.shareRoomLibrary(true);
  assert.equal(guest.getState().hostPage,null);
  assert.deepEqual(personal,[{name:'Personal'}]);
});
