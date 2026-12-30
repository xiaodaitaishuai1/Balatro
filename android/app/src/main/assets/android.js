(() => {
  'use strict';
  const loading = document.querySelector('#loading');
  const retry = document.querySelector('button');
  const zh = navigator.language.startsWith('zh');
  const messages = {
    storage: zh ? '本地存档写入失败，退出后进度可能丢失' : 'Cannot save locally. Progress may be lost.',
    lost: zh ? '画面渲染中断，请重新加载' : 'Graphics interrupted. Please reload.'
  };
  retry.onclick = () => location.reload();
  function showError(error) {
    document.querySelector('#message').textContent = String(error.message || error);
    retry.hidden = loading.hidden = false;
  }

  async function start() {
    const rt = new ATB.Runtime(document.querySelector('canvas'), document.querySelector('main'));
    rt.frameRate = 30;
    // Android 10+ reports system-wide thermal pressure, not a raw temperature.
    window.gameThermal = status => {
      rt.frameRate = status >= 3 ? 15 : status >= 2 ? 20 : status >= 1 ? 24 : 30;
    };
    rt.pixelBudget = 800000;
    if (!rt.gfx.fallback) {
      // Keep the game's scene colours and transitions. The full-screen paint
      // shader otherwise runs five trigonometric passes even on a still table.
      rt.gfx.shaderSources['background.fs'] = `
        extern vec4 colour_1;
        extern vec4 colour_2;
        extern vec4 colour_3;
        vec4 effect(vec4 colour, Image tex, vec2 uv, vec2 sc) {
          vec2 p = sc / love_ScreenSize.xy - vec2(0.60, 0.48);
          float edge = smoothstep(0.0, 0.46, dot(p,p));
          vec3 center = mix(colour_1.rgb, colour_2.rgb, 0.38);
          return vec4(mix(center, colour_3.rgb, edge * 0.78), colour_1.a);
        }`;
    }
    // Only the APK uses these patches. Keep the original browser build and Lua bundle intact.
    installAndroidPerformance(ATB_LUA.files);
    ATB_LUA.files['atb/patches.lua'] += `
      love.system.openURL = function() end
      -- start_up reads settings.jkr before loading the first profile. Apply the
      -- Android defaults once, then respect later changes made in Settings.
      local load_profile = Game.load_profile
      function Game:load_profile(profile)
        local settings = self.SETTINGS
        if not settings.android_motion_v1 then
          settings.reduced_motion = true
          settings.screenshake = 0
          settings.android_motion_v1 = true
        end
        return load_profile(self, profile)
      end
      -- 1.4 persisted the previous hand's display total. In 1.3 this field
      -- returns to zero before selection, sharing its label with the next hand.
      local start_run = Game.start_run
      function Game:start_run(args)
        local saved = args and args.savetext
        if saved and saved.STATE == G.STATES.SELECTING_HAND and self.SETTINGS.android_motion_v2 then
          local round = saved.GAME and saved.GAME.current_round
          local hand = round and round.current_hand
          if hand then hand.chip_total, hand.chip_total_text = 0, '' end
        end
        return start_run(self, args)
      end
      function android_waiting_for_input()
        local state, s = G.STATE, G.STATES
        if G.CONTROLLER.is_cursor_down or G.screenwipe then return false end
        if G.SETTINGS.paused then return true end
        return not G.CONTROLLER.locked and #G.E_MANAGER.queues.base < 2
          and (state == s.MENU or state == s.SELECTING_HAND or state == s.BLIND_SELECT
            or state == s.SHOP or state == s.ROUND_EVAL)
      end
      -- Ordinary shop purchases otherwise revert to the shop-entry checkpoint.
      -- The buy event queues the debit itself, so enqueue the save after that debit.
      local buy = G.FUNCS.buy_from_shop
      G.FUNCS.buy_from_shop = function(e)
        local result = buy(e)
        if result ~= false and e.config.id ~= 'buy_and_use' then
          G.E_MANAGER:add_event(Event({func = function()
            G.E_MANAGER:add_event(Event({func = function()
              if G.STATE == G.STATES.SHOP then save_run() end
              return true
            end}))
            return true
          end}))
        end
        return result
      end
      -- Skip the shader-only intro on devices using Canvas2D.
      if ${!!rt.gfx.fallback} then
        function Game:splash_screen()
          -- The normal splash has an update tick that initializes the tutorial.
          if not self.SETTINGS.tutorial_complete then self.FUNCS.tutorial_controller() end
          self:main_menu()
        end
      end
      -- Some Android WebViews deliver a blank pointerType. Always hit-test
      -- the current press rather than the previous mouse hover position.
      local press = love.mousepressed
      function love.mousepressed(x, y, button) press(x, y, button, true) end
      local external = {
        demo_survey=true, louisf_insta=true, wishlist_steam=true, go_to_playbalatro=true,
        go_to_discord=true, go_to_discord_loc=true, loc_survey=true, go_to_twitter=true
      }
      local add_node = UIBox.set_parent_child
      function UIBox:set_parent_child(node, parent)
        if parent and node.config and external[node.config.button] then return end
        -- The original Play button starts over until the tutorial is complete.
        if node.config and node.config.id == 'main_menu_play'
            and love.filesystem.getInfo(G.SETTINGS.profile..'/save.jkr') then
          node.config.button = 'setup_run'
        end
        return add_node(self, node, parent)
      end

      -- The game dispatches presses after polling, but releases immediately.
      -- On a quick tap let the controller see a pressed frame before the release.
      local poll, pending = love.event.poll, nil
      function love.event.poll()
        local next_event = pending or poll()
        pending = nil
        return function()
          if pending then return end
          local name, a, b, c, d, e, f = next_event()
          if name == 'mousepressed' or name == 'mousereleased' then pending = next_event end
          return name, a, b, c, d, e, f
        end
      end
    `;
    ATB.ui = {
      T: key => messages[key],
      toast(text) {
        const warning = document.querySelector('aside');
        warning.textContent = text;
        warning.hidden = false;
        setTimeout(() => { warning.hidden = true; }, 6000);
      }
    };

    rt.onError = showError;
    let paused = false, flushSaves;
    window.gamePause = value => {
      paused = value;
      if (!rt.host || rt.lastError) return;
      if (paused) {
        rt.stop();
        if (flushSaves) rt.host.callRef(flushSaves, true);
        if (rt.audio.ctx) rt.audio.ctx.suspend();
        for (const source of rt.audio.sources.values()) if (source.el) source.el.pause();
      } else if (!rt.running) {
        rt.host.resetTimer();
        rt.start();
        if (rt.audio.ctx) rt.audio.ctx.resume();
        for (const source of rt.audio.sources.values()) {
          if (source.el && source.playing) source.el.play().catch(() => {});
        }
      }
    };
    window.gameBack = () => {
      if (!rt.running) return;
      rt.pushEvent('keypressed', 'escape', 'escape', false);
      rt.pushEvent('keyreleased', 'escape', 'escape');
    };
    await rt.init();
    rt.boot();
    flushSaves = rt.host.getGlobalRef('android_flush_saves');
    const waiting = rt.host.getGlobalRef('android_waiting_for_input');
    rt.canIdle = () => rt.host.callRef(waiting);
    if (!paused) rt.start();
    loading.hidden = true;
    rt.canvas.focus();
    if (!window.__atbStore.persistent) ATB.ui.toast(messages.storage);
  }
  start().catch(showError);
})();
