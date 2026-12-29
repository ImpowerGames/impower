export const SCENES = `store mood = 0
store mark = 0

scene start
  Before.
  & mood = 1
  if mood == 1 then
    & mark = mark + 1
    -> helper ->
  end
  & mark = mark + 10
  After {mark}.
  -> later
end

scene helper
  & mark = mark + 100
  & mood = mood + 1
  Inside {mood}.
  if mood > 1 then
    & mark = mark + 1000
    ->->
  end
  ->->
end

scene later
  & mark = 0
  -> later.close
  branch close
    & mark = 5
    Close {mark}.
    -> start_again
  end
end

scene start_again
  -> END
end
`;

export const THREADS = `store seen = 0

scene start
  Pick.
  & seen = 1
  <- offer
  & seen = seen + 1
  <- fallback
  & seen = seen + 1
  done
end

scene offer
  & seen = seen + 10
  Offered {seen}.
  choose
    * [Yes]
      & seen = seen + 100
      Yes {seen}.
      -> last
    * [No]
      -> start
  end
  done
end

scene fallback
  & seen = seen + 1000
  done
end

scene last
  & seen = 0
  Last {seen}.
  done
end
`;

export const DEFAULT_CHOICE = `store seen = 0

scene start
  First.
  <- offer
  & seen = seen + 1
  Second {seen}.
  done
end

scene offer
  & seen = seen + 10
  choose
    * ->
      & seen = seen + 100
      Fell through {seen}.
      -> last
  end
  done
end

scene last
  & seen = seen + 1000
  Last {seen}.
  done
end
`;

export const CLOSURES = `store act = nil
store total = 0

scene start
  First.
  & total = 1
  -> maker ->
  & total = total + 1
  & act(2)
  & total = total + 1
  Called {total}.
  & use(act)
  Again {total}.
  -> END
end

scene maker
  local step = 10
  & act = function(n)
    total = total + n * step
    return total
  end
  & total = total + 1
  ->->
end

function use(f)
  total = total + 1
  return f(3)
end
`;

export const CALLBACKS = `store t = {5, 3, 4, 1, 2}
store v = nil
store out = ""
store ok = true
store held = nil

function less(a, b)
  local first = a
  return first < b
end

function sum(a, b)
  if less(1, 2) then
    return 7
  end
  return 8
end

scene start
  First.
  & v = setmetatable({}, { __add = sum, __index = function(t, k) return k end })
  & table.sort(t, less)
  & held = table.sort
  Sorted {t[1]}.
  & held(t, function(a, b) return b < a end)
  & out = v.missing
  & out = v + 1
  Added {out}.
  & ok = pcall(function() local x = nil; return x.y end)
  & ok = pcall(function() return less(1, 2) end)
  Tried {ok}.
  & table.sort(t, less)
  -> END
end
`;

export const RECURSIVE_CALLBACKS = `store n = 0
store v = nil

function sorted(k)
  if k == 0 then
    return 0
  end
  local t = {2, 3, 1}
  table.sort(t, function(a, b)
    sorted(k - 1)
    n = n + 1
    return a < b
  end)
  n = n + 100
  return n
end

function guarded(k)
  local ok = pcall(function()
    if k > 0 then
      guarded(k - 1)
    end
    local t = {2, 1}
    table.sort(t, function(a, b)
      local missing = nil
      return missing.name
    end)
    n = n + 1000
  end)
  n = n + 1
  return ok
end

function added(a, b)
  if b > 0 then
    n = n + 1
    return v + (b - 1)
  end
  return b
end

scene start
  First.
  & sorted(2)
  & n = n + 1
  Sorted {n}.
  & guarded(2)
  & n = n + 1
  Guarded {n}.
  & v = setmetatable({}, { __add = added })
  & n = v + 3
  Added {n}.
end
`;

export const HELD_CALLBACKS = `store n = 0
store sorts = nil
store tries = nil
store again = nil

function count(k)
  n = n + k
  return n
end

scene start
  First.
  & sorts = table.sort
  & tries = pcall
  & again = function(k)
    if k > 0 then
      return again(k - 1)
    end
    return count(k)
  end
  & sorts({3, 1, 2}, function(a, b)
    count(1)
    again(2)
    return a < b
  end)
  & n = n + 1
  Sorted {n}.
  & tries(function()
    count(5)
    local missing = nil
    return missing.name
  end)
  & n = n + 1
  Tried {n}.
  & again(3)
  Again {n}.
end
`;

export const REPEATED_WARNING = `store n = 0
store t = {2, 1}

function compare(a, b)
  n = n + 1
  local joined = __unjoined()
  if n >= 2 then
    local missing = nil
    return missing.name
  end
  return a < b
end

scene start
  First.
  & table.sort(t, compare)
  & table.sort(t, compare)
  Never.
end
`;

export const RECURSIVE_WARNING = `store n = 0

function recur(k)
  if k == 0 then
    return 0
  end
  local t = {2, 1}
  table.sort(t, function(a, b)
    if k == 2 then
      local joined = __unjoined()
      recur(1)
      local missing = nil
      return missing.name
    end
    return a < b
  end)
  n = n + 100
  return n
end

scene start
  First.
  & recur(2)
  Never.
end
`;

const endlessCallback = (sort: string): string => `store n = 0
store sorts = nil

function recur(k)
  if k == 0 then
    return 0
  end
  local t = {2, 1}
  ${sort}(t, function(a, b)
    if k == 2 then
      recur(1)
      while true do
        n = n + 1
      end
    end
    return a < b
  end)
  return n
end

scene start
  First.
  & sorts = table.sort
  & recur(2)
  Never.
end
`;

export const ENDLESS_CALLBACK = endlessCallback("table.sort");

export const ENDLESS_HELD_CALLBACK = endlessCallback("sorts");

export const CALLBACK_ERROR = `store t = {3, 1, 2}
store n = 0

function less(a, b)
  n = n + 1
  return a.x < b.x
end

scene start
  First.
  & n = 1
  & table.sort(t, less)
  Never.
end
`;

export const PLAIN_ERROR = `store n = 0

function broken()
  n = n + 1
  local missing = nil
  return missing.name
end

scene start
  First.
  & n = 1
  & n = broken()
  Never.
end
`;

export const RECURSION = `store n = 0

function deeper(k)
  n = n + 1
  return deeper(k + 1)
end

scene start
  First.
  & n = 1
  & deeper(1)
  Never.
end
`;

export const LOOP = `store n = 0

scene start
  First.
  for i = 1, 6 do
    n = n + i
  end
  Counted {n}.
  while true do
    n = n + 1
  end
  Never.
end
`;

export const MENUS = `store trust = 0

scene start
  HERO: Hello.
  choose
    * [Ask]
      & trust = trust + 1
      HERO: I asked.
    * [Wait]
      & trust = trust - 1
      HERO: I waited.
  end
  if trust > 0 then
    & trust = trust + 1
    GUARD: Come in.
  else
    GUARD: Go away.
    -> outside
  end
  for i = 1, 3 do
    & trust = trust + i
    Step {i}.
  end
  choose
    + [Leave] -> outside
    + [Stay]
      Stayed {trust}.
  end
  -> outside
end

scene outside
  & trust = trust * 2
  Outside {trust}.
  done
end
`;

export const WARNINGS = `store n = 0

function broken()
  n = n + 1
  local missing = nil
  return missing.name
end

scene start
  First.
  & n = 1
  Second > .. third.
  & n = 2
  Fourth > .. fifth {broken()}.
  Never.
end
`;

export const STREAMS = `store mode = "auto"
store gap = "0.6s"
store page = ""
store keep = 0
store side = "top"
store seen = 0

function slower()
  gap = "2s"
  seen = seen + 1
  return seen
end

replace layout dialogue {
  stream.thread #advance={mode} #pause={gap} #replace={page} #carry={keep} #stack={side} {
    template.bubble #kind=dialogue { text }
  }
}

layout phone {
  stream.log #advance=auto #pause={gap} {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  MIA: One {seen}.
  MIA: Two {slower()}. >
  & side = "bottom"
  MIA: Three {seen}.
  & keep = 1
  & page = "run"
  MIA: Four {slower()}.
  MIA: Five. >
  if seen > 1 then
    & gap = "1s"
    MIA: Six {seen}.
  end
  [[clear dialogue]]
  & mode = "click"
  MIA: Seven {seen}.
  MIA: Eight {slower()}.
  choose
    * [Text]
      & mode = "auto"
      [[open phone]]
      MIA: Nine {seen}.
      MIA: Ten {slower()}.
    * [Talk]
      MIA: Eleven {seen}.
  end
  for i = 1, 3 do
    & seen = seen + i
    MIA: Count {i}.
  end
  [[close phone]]
  MIA: Last {seen}.
end
`;

const streamChanges = (first: string, second: string): string => `store mode = "${first}"
store seen = 0

function second()
  mode = "${second}"
  seen = seen + 1
  return seen
end

function first()
  mode = "${first}"
  seen = seen + 10
  return seen
end

replace layout dialogue {
  stream.thread #advance={mode} {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  MIA: One {seen}.
  MIA: Two {seen}.
  & mode = "${second}"
  & seen = seen + 1
  MIA: Three {seen}.
  MIA: Four {seen}.
  & mode = "${first}"
  MIA: Five {seen}.
  MIA: Six {second()} then {seen}.
  MIA: Seven {seen}.
  MIA: Eight {first()} then {second()} then {first()}.
  MIA: Nine {seen}.
  & mode = "${second}"
  choose
    * [Again]
      MIA: Ten {seen}.
      & mode = "${first}"
      MIA: Eleven {second()}.
      -> further
    * [On]
      & mode = "${second}"
      -> further
  end
end

scene further
  & seen = seen + 1
  MIA: Twelve {seen}.
  & mode = "${first}"
  MIA: Thirteen {seen}.
  & mode = "${second}"
  -> last
end

scene last
  MIA: Fourteen {first()}.
  MIA: Fifteen {seen}.
  MIA: Sixteen {second()}.
  & mode = "${first}"
end
`;

export const STREAM_SLOWS = streamChanges("auto", "click");

export const STREAM_HURRIES = streamChanges("click", "auto");

export const STREAM_ENTRIES = `store timing = "after"
store origin = "draft"
store seen = 0

function late()
  timing = "after"
  origin = "status"
  seen = seen + 1
  return seen
end

layout phone {
  stream.thread #advance=auto {
    template.bubble #kind=dialogue #add={timing} #from={origin} { text }
  }
  compose {
    content.draft #kind=dialogue { text }
  }
  status.bar { image }
}

scene start
  [[open phone]]
  MIA: One {seen}.
  MIA: Two {seen}.
  & timing = nil
  & origin = "nowhere"
  MIA: Three {seen}.
  MIA: Four {late()}.
  & origin = nil
  MIA: Five {seen}.
  choose
    * [Again]
      & timing = nil
      MIA: Six {late()} then {seen}.
    * [Close]
      [[close phone]]
      MIA: Seven {seen}.
  end
  & origin = "draft"
  MIA: Eight {seen}.
  [[close phone]]
end
`;

export const SHOWN_IN_FUNCTIONS = `store x = 0

function say(line)
  display({ text = line })
end

function outer(line)
  x = x + 1
  say(line)
end

function counted(line)
  say(line)
  x = x + 1
  return x
end

scene start
  & say("One.")
  & x = x + 1
  & outer("Two.")
  & x = x + 1
  & x = counted("Three.") + 10
  & outer("Four.")
  -> later
end

scene later
  & say("Five.")
  & x = x + 1
  -> last
end

scene last
  Last {x}.
end
`;
