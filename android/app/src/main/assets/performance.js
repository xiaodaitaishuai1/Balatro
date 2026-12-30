// Patch only the in-memory Android copy. Fail loudly on incompatible bundle changes.
function installAndroidPerformance(files) {
  'use strict';
  function edit(file, pattern, replacement, expected = 1) {
    let count = 0;
    const source = files[file].replace(pattern, (...args) => {
      count++;
      return typeof replacement === 'function' ? replacement(...args) : replacement;
    });
    if (count !== expected) throw Error('Unexpected Lua source in ' + file + ': ' + pattern);
    files[file] = source;
  }

  // Don't carry the 100 ms waiting cadence into the first tap animation.
  edit('main.lua', /for name, a,b,c,d,e,f in love.event.poll\(\) do/,
    match => match + "\n                if (name == 'mousepressed' or name == 'keypressed') and dt_smooth > 0.06 then dt_smooth = 1/30 end");

  // The cash-out box is positioned relative to the panel, but is not its child.
  // Remember ownership separately so draw order and hit-testing are unchanged.
  edit('functions/common_events.lua',
    /UIBox\{(?=\s+definition = \{n=G\.UIT\.ROOT,[^\n]+\s+\{n=G\.UIT\.R, config=\{id = 'cash_out_button')/,
    'G.round_eval.cash_out_box = UIBox{');

  // Particles:init adds a numeric child as well as the named reference on
  // the persistent blind. Remove both once the defeated blind is offscreen.
  edit('blind.lua', /self:set_blind\(nil, nil, true\) return true end\)/,
    `local particles = self.children.particles
            self.children.particles = nil
            if particles and not particles.REMOVED then particles:remove() end
            self:set_blind(nil, nil, true) return true end)`);

  // Keep initialization, focus handling and child destruction in the engine.
  // Only replace registry scans. GUI layout can call set_values twice on one label.
  edit('engine/ui.lua', /if not recalculate or not self\.T then\s+Moveable\.init\(self,\{T = _T\}\)/,
    'if not self.T then\n        Moveable.init(self,{T = _T})');
  const scan = /for k, v in pairs\((G\.(?:MOVEABLES|I\.(?:MOVEABLE|NODE|POPUP)|STAGE_OBJECTS\[G\.STAGE\]))\) do\s+if v == self then\s+table\.remove\(\1, k\)\s+break;\s+end\s+end/g;
  for (const [file, count] of [['engine/node.lua', 3], ['engine/moveable.lua', 2]]) {
    edit(file, scan, (_, list) => 'android_unregister(' + list + ', self)', count);
  }

  // Only these two hot loops have guaranteed dense arrays. The game's generic
  // pairs shim must still handle mixed tables, holes and custom iterators.
  edit('game.lua', /for k, v in pairs\(self\.MOVEABLES\) do/g,
    'for k, v in android_active_nodes(self.MOVEABLES) do', 2);

  edit('game.lua', /if G\.FILE_HANDLER and G\.FILE_HANDLER and G\.FILE_HANDLER\.update_queued and \([\s\S]*?G\.FILE_HANDLER\.run = nil\s+end(?=\s+end\s+function Game:draw\()/,
    'android_flush_saves(false)');
  edit('game.lua', /G\.ARGS\.save_metrics = G\.METRICS\s+G\.FILE_HANDLER = G\.FILE_HANDLER or \{\}\s+G\.FILE_HANDLER\.settings = true/,
    'G.ARGS.save_metrics = G.METRICS\n    G.FILE_HANDLER = G.FILE_HANDLER or {}\n    G.FILE_HANDLER.metrics = true');

  // Lua's original serializer repeatedly copies the whole prefix for every
  // table entry. Reuse quoted field names and concatenate once per table.
  const packer = 'engine/string_packer.lua';
  edit(packer, /function STR_PACK\(data, recursive\)\s+local ret_str = [^\r\n]+/,
    'local quoted, cached = {}, 0\nfunction STR_PACK(data, recursive)\n  local parts = {recursive and "{" or "return {"}');
  edit(packer, /i = '\['\.\.string\.format\("%q",i\)\.\.'\]'/,
    'local key = quoted[i]\n' +
    '            if not key then\n' +
    '              key = "["..string.format("%q",i).."]"\n' +
    '              if cached < 1024 then quoted[i] = key; cached = cached+1 end\n' +
    '            end\n            i = key');
  edit(packer, /ret_str = ret_str\.\.i\.\."="\.\.v\.\.","/, 'parts[#parts+1] = i.."="..v..","');
  edit(packer, /return ret_str\.\."}"/, 'return table.concat(parts).."}"');

  files['atb/patches.lua'] += `
    do
      -- Use a bounded iterator: callbacks can remove or append nodes during update.
      function android_active_nodes(list)
        local limit = #list
        return function(t, i)
          while i < limit do
            i = i + 1
            local node = t[i]
            if node and not node.REMOVED then return i, node end
          end
        end, list, 0
      end

      local dirty
      function android_unregister(list, node)
        if dirty then
          dirty[list] = true
          return
        end
        for i=1,#list do
          if list[i] == node then table.remove(list,i); return end
        end
      end

      local function compact(list)
        local write = 1
        for read=1,#list do
          local node = list[read]
          if not node.REMOVED then
            if write ~= read then list[write] = node end
            write = write + 1
          end
        end
        for i=#list,write,-1 do list[i] = nil end
      end

      local remove = UIBox.remove
      function UIBox:remove()
        if self.REMOVED or self.android_removing then return end
        self.android_removing = true
        local outer = not dirty
        if outer then dirty = {} end
        if self.cash_out_box then
          self.cash_out_box:remove()
          self.cash_out_box = nil
        end
        remove(self)
        if outer then
          for list in pairs(dirty) do compact(list) end
          dirty = nil
          -- Node.remove clears current targets. Drop old hover/drag pointers
          -- and queued focus changes before the next controller update.
          local c = G.CONTROLLER
          c:cull_registry()
          for _,key in ipairs({'hovering','dragging','focused','clicked','cursor_hover','released_on'}) do
            local ref = c[key]
            if ref and ref.prev_target and ref.prev_target.REMOVED then ref.prev_target = nil end
          end
          if c.snap_cursor_to and c.snap_cursor_to.node and c.snap_cursor_to.node.REMOVED then
            c.snap_cursor_to = nil
          end
        end
      end

      -- Discard only events with an explicit, destroyed UI owner. Let the
      -- event manager retire them normally instead of mutating a live queue.
      local handle = Event.handle
      function Event:handle(result)
        local ref = self.ease or self.condition
        local node = ref and ref.ref_table
        if node and node.REMOVED and (getmetatable(node)==UIBox or getmetatable(node)==UIElement) then
          result.completed, result.time_done, result.blocking = true, true, false
          return
        end
        return handle(self, result)
      end
    end

    do
      -- Keep the original save_run snapshot, including temporary G.action.
      -- The last snapshot in an update is committed before drawing that frame.
      local function settled()
        local state = G.STATE
        return not G.screenwipe and not G.CONTROLLER.locked
          and (G.SETTINGS.paused or state == G.STATES.MENU or state == G.STATES.SELECTING_HAND
            or state == G.STATES.SHOP or state == G.STATES.BLIND_SELECT or state == G.STATES.ROUND_EVAL)
          and #G.E_MANAGER.queues.base < 2
      end
      function android_flush_saves(force)
        local f = G.FILE_HANDLER
        if not f or not f.update_queued or not G.SAVE_MANAGER then return end
        local channel = G.SAVE_MANAGER.channel
        local now, profile = G.TIMERS.UPTIME, G.SETTINGS.profile
        local checkpoint = f.run
        if checkpoint then
          channel:push({type='save_run', save_table=G.ARGS.save_run, profile_num=profile})
          f.run, G.SAVED_GAME = nil, nil
        end
        -- Keep unlocks, profile switches and suspension durable. Avoid stacking
        -- optional work on the same frame as an ordinary run checkpoint.
        local urgent = force or f.force or f.last_sent_stage ~= G.STAGE
        if f.settings or f.metrics or f.progress then
          f.pending_since = f.pending_since or now
          if not urgent and not f.progress and now-f.pending_since < 2
              and (checkpoint or not settled()) then return end
          if f.progress then
            channel:push({type='save_progress', save_progress=G.ARGS.save_progress})
          elseif f.settings then
            channel:push({type='save_settings', save_settings=G.SETTINGS,
              profile_num=profile, save_profile=G.PROFILES[profile]})
          end
          if f.metrics and G.ARGS.save_metrics then
            channel:push({type='save_metrics', save_metrics=G.ARGS.save_metrics})
          end
        end
        f.last_sent_stage, f.last_sent_time, f.last_sent_pause = G.STAGE, now, G.SETTINGS.paused
        f.settings, f.metrics, f.progress, f.pending_since = nil,nil,nil,nil
        f.force, f.update_queued = false,false
      end
      local load_profile = Game.load_profile
      function Game:load_profile(profile)
        if self.SETTINGS.profile ~= profile then android_flush_saves(true) end
        return load_profile(self, profile)
      end
    end
  `;
}
