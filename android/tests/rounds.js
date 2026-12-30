// Exercise the APK's update and draw calls. Time CPU frame work, not display refresh.
live => {
  const host = rt.host;
  let onFrame;
  if (live) {
    // Use the APK scheduler, including its actual clock, pacing and idle logic.
    const invoke = host.callRef.bind(host);
    host.callRef = (ref, ...args) => {
      if (ref !== rt.stepRef || !onFrame) return invoke(ref, ...args);
      const done = onFrame;
      onFrame = null;
      const start = performance.now();
      const result = invoke(ref, ...args);
      done(performance.now() - start);
      return result;
    };
  } else {
    rt.stop();
    window.__atbSimClock = 1000;
    host.resetTimer();
  }
  host.run(`
    function status()
      local s = G.STATES
      if G.pack_cards and G.pack_cards.cards and G.pack_cards.cards[1] then
        local skip = {config={}}
        G.FUNCS.can_skip_booster(skip)
        if skip.config.button then return 'pack' end
      end
      if G.STATE == s.ROUND_EVAL and G.round_eval then
        for _,box in ipairs(G.I.UIBOX) do
          local button = box:get_UIE_by_ID("cash_out_button")
          if button and button.config.button and box.config.major == G.round_eval then
            return 'cash'
          end
        end
      end
      if G.CONTROLLER.locked or #G.E_MANAGER.queues.base >= 3 then return '' end
      if G.STATE == s.SHOP and G.shop then return 'shop' end
      if G.STATE == s.BLIND_SELECT and G.blind_select then return 'blind' end
      if G.STATE == s.SELECTING_HAND and #G.hand.cards >= 8 then return 'hand' end
      return ''
    end
    function score()
      -- Fixed win condition for repeatable transitions, as in atb/verify.lua.
      G.GAME.blind.chips = 1
      G.GAME.blind.chip_text = '1'
      G.hand:unhighlight_all()
      for i=1,3 do G.hand:add_to_highlighted(G.hand.cards[i]) end
      G.FUNCS.play_cards_from_highlighted()
    end
    function cash()
      for _,box in ipairs(G.I.UIBOX) do
        local b = box:get_UIE_by_ID("cash_out_button")
        if b and b.config.button and box.config.major == G.round_eval then b:click() return end
      end
      error('no cash-out button')
    end
    function buy()
      G.GAME.dollars = 100
      local c = assert(G.shop_jokers.cards[1])
      expected_balance = G.GAME.dollars - c.cost
      G.FUNCS.buy_from_shop({config={ref_table=c}})
    end
    function check_purchase()
      assert(G.GAME.dollars == expected_balance)
      local saved = STR_UNPACK(get_compressed(G.SETTINGS.profile..'/save.jkr'))
      assert(saved.GAME.dollars == expected_balance, 'purchase not saved')
    end
    function open_pack()
      local c = assert(G.shop_booster.cards[1])
      G.FUNCS.use_card({config={ref_table=c}})
    end
    function skip_pack() G.FUNCS.skip_booster() end
    function leave() G.FUNCS.toggle_shop() end
    function deal() G.FUNCS.select_blind({config={ref_table=G.P_BLINDS.bl_small}}) end
    function counts()
      local cash, removed = 0, 0
      for _,box in ipairs(G.I.UIBOX) do
        if box:get_UIE_by_ID('cash_out_button') then cash = cash + 1 end
      end
      for num,list in ipairs({G.MOVEABLES,G.STAGE_OBJECTS[G.STAGE],G.I.UIBOX}) do
        local seen = {}
        for i=1,#list do
          local item = list[i]
          assert(item,'registry hole')
          assert(not seen[item], 'duplicate in registry '..num..', ID '..item.ID)
          seen[item] = i
          if item.REMOVED then removed = removed + 1 end
        end
      end
      return {cash, removed, #G.MOVEABLES, #G.I.UIBOX}
    end
  `);
  const refs = {};
  for (const name of ['score','cash','buy','check_purchase','open_pack','skip_pack','leave','deal','status','counts']) {
    refs[name] = host.getGlobalRef(name);
  }
  const call = name => host.callRef(refs[name]);
  window.runRound = async shop => {
    const frames = [], report = {};
    const actions = [['score','cash'], ['cash','shop'], ['leave','blind'], ['deal','hand']];
    if (shop) actions.splice(2, 0, ['buy','shop'], ['open_pack','pack'], ['skip_pack','shop']);
    for (const [name, goal] of actions) {
      let stable = 0, peak = 0;
      if (live) {
        rt.lastInputAt = performance.now();
        if (rt.wake) rt.wake();
      }
      call(name);
      for (let i = 0; i < 500; i++) {
        let ms;
        if (live) {
          ms = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error('Stalled: ' + name)), 5000);
            onFrame = value => { clearTimeout(timer); resolve(value); };
          });
        } else {
          window.__atbSimClock += 0.05;
          const t = performance.now();
          host.callRef(rt.stepRef);
          ms = performance.now() - t;
        }
        frames.push(ms);
        peak = Math.max(peak, ms);
        stable = call('status') === goal ? stable + 1 : 0;
        if (stable >= 7 && i >= 12) break;
        if (i === 499) throw Error('Timeout: ' + name);
        if (!live && i % 15 === 14) await new Promise(r => setTimeout(r, 0));
      }
      report[name] = Math.round(peak);
      if (name === 'cash') report.orphan = call('counts')[0];
      if (name === 'buy') call('check_purchase');
    }
    [, report.removed, report.nodes, report.boxes] = call('counts');
    report.sources = rt.audio.sources.size;
    report.fonts = rt.text.fonts.length;
    report.frames = frames.length;
    frames.sort((a,b) => a-b);
    report.frame = +frames[frames.length >> 1].toFixed(2);
    report.p95 = +frames[Math.floor(frames.length * 0.95)].toFixed(2);
    return report;
  };
}
