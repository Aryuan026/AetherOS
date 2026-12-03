// Synthetic scratch origin only. Reload reads the saved conversation without reseeding it.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { OSProvider, useOS } from '../../context/OSContext';
import Chat from '../../apps/Chat';
import { DB } from '../../utils/db';
import '../../styles.css';

const scope = { charId:'quote-test', personaMaskId:'quote-mask', progressBundleId:'quote-bundle' };
async function start() {
  if (!localStorage.getItem('quote-seeded')) {
    await DB.saveUserProfile({name:'玩家',avatar:'',bio:'',activePersonaMaskId:scope.personaMaskId,activeProgressBundleId:scope.progressBundleId,
      personaMasks:[{id:scope.personaMaskId,label:'试演',name:'玩家',bio:'',avatar:'',progressBundleId:scope.progressBundleId,linkedCharacterIds:[scope.charId],createdAt:1,updatedAt:1}],
      progressBundles:[{id:scope.progressBundleId,maskId:scope.personaMaskId,label:'试演',surfacePolicy:{},createdAt:1,updatedAt:1}]});
    await DB.saveCharacter({id:scope.charId,name:'陆川',avatar:'',description:'朋友',systemPrompt:'日常相处的朋友。',memories:[],emotionConfig:{enabled:false},
      chatVoiceEnabled:true,voiceProfile:{voiceId:'synthetic-voice'}});
    localStorage.setItem('os_last_active_char_id',scope.charId);
    localStorage.setItem('os_api_config',JSON.stringify({baseUrl:location.origin+'/model',apiKey:'synthetic',model:'test'}));
    localStorage.setItem('quote-seeded','1');
  }
  Object.assign(window,{quoteDB:DB,quoteScope:scope});
  createRoot(document.getElementById('root')!).render(<OSProvider><Surface/></OSProvider>);
}
function Surface() { return useOS().isDataLoaded ? <Chat/> : null; }
void start();
