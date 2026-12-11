export function characters(chapter = 'C001') {
  const evidence = [{chapter_id:chapter, quote:''}];
  const viewer = {viewer:'侍卫',facet:'果决',steal_channel:'A',shot_structure:'reaction_after',portrait_function:'衬托',evidence};
  const reveal = {batch_order:1,audience_batch:'众人',knowledge_state:'partial',trigger_beat:'逃走',chapter_ref:chapter,reader_state:'knows',payoff_type:'释放',planted_ref:[chapter]};
  return {
    characters:['老王','白芷','侍卫'].map((name,i)=>({name,aliases:i ? [] : ['老王爷'],tier:i<2?'lead':'antagonist',function_archetype:'解谜人',desire:'真相',fear:'孤独',bottom_line:'不杀',misbelief_lie:'孤立无援',wound_ghost:'背叛',slider_profile:{sympathy:1,competence:3,proactivity:5,moving_slider:'主动'},voice_signature:'简短',arc:{start:'失意',end:'平静',turns:[{chapter_id:chapter,shift:'失手'}]},relationship_role:'盟友',evidence_chapters:[chapter]})),
    pov_portrait_ledger:[{subject:'老王爷',viewers:[viewer,{...viewer,viewer:'白芷'}]}],
    reveal_schedule:[{secret_id:'key',secret_desc:'藏匿之处',rows:[reveal,{...reveal,batch_order:2}]}],reveal_invariants:['先知者先行'],
    character_recipe_cards:['勇敢','睿智','仁慈'].map(name=>({name,trigger:'相逢',effect:'结盟',evidence_chapters:[chapter]})),
  };
}
export function story(chapter = 'C001') {
  const span={from_chapter:chapter,to_chapter:chapter};
  return {logline:'藏在井里的秘密',book_synopsis:'众人相逢后打开了密室。'.repeat(16),story_threads:['夺宝','营救'].map(thread_name=>({thread_name,thread_type:'主线',positioning:'秘密留待破解',stages:[{...span,stage_summary:'她与同伴终于找到钥匙。'.repeat(2)}],linked_secret_ids:['key']})),story_segments:['初遇','决战','余波'].map(segment_title=>({...span,segment_title,summary:'她与同伴终于找到钥匙。'.repeat(4),turn:'门锁终于打开'})),setting_bible:['密室','旧宫','铜锁','钥匙','庭院'].map(item=>({category:'关键地点与道具',item,description:'夜色里无人看见的秘密。',evidence_chapters:[chapter]}))};
}
export function layerReply(user:string) {
  if (user.startsWith('# 任务 · 人物层')) return {character_layer:characters()};
  if (user.startsWith('# 任务 · 故事层')) return {story_layer:story()};
}
