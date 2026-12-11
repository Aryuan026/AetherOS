// Only served inside the browser test's temporary localhost origin.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { OSProvider, useOS } from '../../context/OSContext';
import { DB } from '../../utils/db';
import DateApp from '../../apps/DateApp';
import Chat from '../../apps/Chat';
import { AppID, type CharacterProfile } from '../../types';
import '../../styles.css';

const scope = {charId:'dinner-test', personaMaskId:'dinner-mask', progressBundleId:'dinner-bundle'};
const name = '晚饭试演';
async function start() {
    if (!localStorage.getItem('dinner-seeded')) {
        await DB.saveUserProfile({name:'玩家',avatar:'',bio:'',activePersonaMaskId:scope.personaMaskId,activeProgressBundleId:scope.progressBundleId,
            personaMasks:[{id:scope.personaMaskId,label:'测试',name:'玩家',bio:'',avatar:'',progressBundleId:scope.progressBundleId,linkedCharacterIds:[scope.charId],createdAt:1,updatedAt:1}],
            progressBundles:[{id:scope.progressBundleId,maskId:scope.personaMaskId,label:'测试',surfacePolicy:{},createdAt:1,updatedAt:1}]});
        await DB.saveCharacter({id:scope.charId,name,avatar:'',description:'一起做晚饭的朋友，喜欢说简短自然的中文。',systemPrompt:'日常相处的朋友。',memories:[],datePresentationPreference:'reading',contextLimit:12} as CharacterProfile);
        localStorage.setItem('os_api_config',JSON.stringify({baseUrl:location.origin+'/table-test',apiKey:'synthetic',model:'test',minimaxApiKey:'',minimaxGroupId:''}));
        localStorage.setItem('dinner-seeded','1');
    }
    Object.assign(window,{ dinnerDB:DB, dinnerScope:scope });
    createRoot(document.getElementById('root')!).render(<OSProvider><Surface /></OSProvider>);
}
function Surface() {
    const os = useOS();
    if (!os.isDataLoaded) return null;
    return <><nav><button onClick={()=>os.openApp(AppID.Date)}>打开见面</button>
        <button onClick={()=>{os.setActiveCharacterId(scope.charId);os.openApp(AppID.Chat);}}>打开聊天</button></nav>
        <main style={{position:'relative',height:'calc(100dvh - 40px)'}}>{os.activeApp===AppID.Chat ? <Chat/> : <DateApp/>}</main></>;
}
void start();
