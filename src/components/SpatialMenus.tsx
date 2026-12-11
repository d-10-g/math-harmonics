import { useEffect, useState } from "react";
import { useXR } from "@react-three/xr";
import { Container, Text } from "@react-three/uikit";
import {
  readSpatialMenus, menuLabel,
  orderSpatialMenus, searchSpatialMenus,
  setMenuValue,
  stepMenuValue,
  type MenuItem,
  type MenuSection,
} from "../lib/spatialMenu";

export function MenuButton({
  label,
  onPress,
  active = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
}) {
  return (
    <Container
      height={42}
      flexGrow={1}
      borderRadius={7}
      paddingX={9}
      alignItems="center"
      justifyContent="center"
      backgroundColor={disabled ? "#111522" : active ? "#116e6b" : "#202840"}
      hover={{ backgroundColor: disabled ? "#111522" : "#394365" }}
      onPointerDown={(event: any) => {
        event.stopPropagation();
        if (!disabled) onPress();
      }}
    >
      <Text fontSize={14} color={disabled ? "#62677c" : "#f4f6ff"}>
        {menuLabel(label)}
      </Text>
    </Container>
  );
}
const PAGE_SIZE = 5;
const keyboards = [
  "1234567890",
  "qwertyuiop",
  "asdfghjkl",
  "zxcvbnm",
  "+-*/().,=<>",
  "[]{}_:;!?\\",
  "@#$%^&|~\"'",
];
function Editor({
  label,
  initialValue,
  apply,
  close,
}: {
  label: string;
  initialValue: string;
  apply: (value: string) => void;
  close: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [cursor, setCursor] = useState(initialValue.length);
  const [shift, setShift] = useState(false);
  const insert = (characters: string) => {
    setValue(value.slice(0, cursor) + characters + value.slice(cursor));
    setCursor(cursor + characters.length);
  };
  return (
    <Container flexDirection="column" gap={6}>
      <Text fontSize={13} color="#c7d2fe">
        {menuLabel(label)}
      </Text>
      <Container
        height={85}
        backgroundColor="#080b14"
        padding={8}
        overflow="scroll"
      >
        <Text fontSize={12} color="#ffffff">
          {value.slice(Math.max(0, cursor - 130), cursor) +
            "|" +
            value.slice(cursor, cursor + 130)}
        </Text>
      </Container>
      <Container flexDirection="row" gap={5}>
        <MenuButton label="Home" onPress={() => setCursor(0)} />
        <MenuButton
          label="←"
          onPress={() => setCursor(Math.max(0, cursor - 1))}
        />
        <MenuButton
          label="→"
          onPress={() => setCursor(Math.min(value.length, cursor + 1))}
        />
        <MenuButton label="End" onPress={() => setCursor(value.length)} />
        <MenuButton
          label="Backspace"
          onPress={() => {
            if (cursor) {
              setValue(value.slice(0, cursor - 1) + value.slice(cursor));
              setCursor(cursor - 1);
            }
          }}
        />
      </Container>
      {keyboards.map((row) => (
        <Container key={row} flexDirection="row" gap={3}>
          {Array.from(shift ? row.toUpperCase() : row).map((character) => (
            <MenuButton
              key={character}
              label={character}
              onPress={() => insert(character)}
            />
          ))}
        </Container>
      ))}
      <Container flexDirection="row" gap={5}>
        <MenuButton
          label="Shift"
          active={shift}
          onPress={() => setShift(!shift)}
        />
        <MenuButton label="Space" onPress={() => insert(" ")} />
        <MenuButton label="Newline" onPress={() => insert("\n")} />
        <MenuButton
          label="Clear"
          onPress={() => {
            setValue("");
            setCursor(0);
          }}
        />
      </Container>
      <Container flexDirection="row" gap={5}>
        <MenuButton label="Cancel" onPress={close} />
        <MenuButton
          label="Apply"
          active
          onPress={() => {
            apply(value);
            close();
          }}
        />
      </Container>
    </Container>
  );
}
function Choices({ item, close, query }: { item: MenuItem; close: () => void; query: string }) {
  const clean = (s: string) => menuLabel(s).toLowerCase();
  const [filter, setFilter] = useState(() =>
    query && item.options.some(o => clean(o.label).includes(clean(query))) ? query : "");
  const [searching, setSearching] = useState(false);
  const options = filter ? item.options.filter(o => clean(o.label).includes(clean(filter))) : item.options;
  const [page, setPage] = useState(
    filter ? 0 : Math.max(
      0,
      Math.floor(
        item.options.findIndex((option) => option.value === item.value) /
          PAGE_SIZE,
      ),
    ),
  );
  if (searching) return <Editor label={item.label} initialValue={filter}
    apply={value => { setFilter(value.trim()); setPage(0); }} close={() => setSearching(false)} />;
  return (
    <Container flexDirection="column" gap={6}>
      <Text fontSize={13} color="#c7d2fe">{menuLabel(item.label)}</Text>
      {(item.options.length > PAGE_SIZE || filter) && <Container flexDirection="row" gap={5}>
        <MenuButton label={filter ? "Find: " + filter.slice(0, 24) : "Find a choice"} onPress={() => setSearching(true)} />
        {filter && <MenuButton label="Show all" onPress={() => { setFilter(""); setPage(0); }} />}
      </Container>}
      {!options.length && <Text fontSize={13} color="#bbc4e4">No matches</Text>}
      {options
        .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
        .map((option, index) => (
          <MenuButton
            key={index}
            label={option.label}
            active={item.value === option.value}
            disabled={option.disabled}
            onPress={() => {
              setMenuValue(item, option.value);
              close();
            }}
          />
        ))}
      {options.length > PAGE_SIZE && <Pager page={page} count={options.length} setPage={setPage} />}
      <MenuButton label="Back" onPress={close} />
    </Container>
  );
}
function Pager({
  page,
  count,
  setPage,
}: {
  page: number;
  count: number;
  setPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  return (
    <Container flexDirection="row" gap={6} alignItems="center">
      <MenuButton
        label="Previous"
        disabled={page === 0}
        onPress={() => setPage(page - 1)}
      />
      <Text fontSize={12} color="#99a3c5">{`${page + 1} / ${pages}`}</Text>
      <MenuButton
        label="Next"
        disabled={page >= pages - 1}
        onPress={() => setPage(page + 1)}
      />
    </Container>
  );
}
export default function SpatialMenus() {
  const session = useXR((state) => state.session);
  const [sections, setSections] = useState<MenuSection[]>([]);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  // Timer works during immersive sessions, when window rAF is suspended. Only
  // active while this tab is mounted; observes properties as well as attributes.
  useEffect(() => {
    let fingerprint = "";
    const refresh = () => {
      const next = orderSpatialMenus(readSpatialMenus(document));
      const signature = JSON.stringify(next, (key, value) =>
        key === "element" ? undefined : value,
      );
      if (signature !== fingerprint) {
        fingerprint = signature;
        setSections(next);
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 250);
    return () => window.clearInterval(timer);
  }, []);
  const section = sections.find((candidate) => candidate.id === sectionId);
  const searchingAll = !section && query.length > 0;
  const items = query ? searchSpatialMenus(section ? [section] : sections, query) : section?.items ?? [];
  const quick = sections.filter(entry => ["Controls · Scenes", "Controls · Flight FX", "Controls · Backdrop",
    "Controls · Music folder"].includes(entry.label));
  const otherMenus = sections.filter(entry => !quick.includes(entry));
  const count = section || searchingAll ? items.length : otherMenus.length;
  const safePage = Math.min(
    page,
    Math.max(0, Math.ceil(count / PAGE_SIZE) - 1),
  );
  const changeSection = (id: string | null) => {
    setSectionId(id);
    setPage(0);
    setNotice("");
    setQuery("");
  };
  if (searching)
    return (
      <Editor
        label="Find a control or preset"
        initialValue={query}
        apply={(value) => {
          setQuery(value);
          setPage(0);
        }}
        close={() => setSearching(false)}
      />
    );
  if (editing)
    return editing.kind === "select" ? (
      <Choices query={query} item={editing} close={() => setEditing(null)} />
    ) : (
      <Editor
        label={editing.label}
        initialValue={editing.value}
        apply={(value) => setMenuValue(editing, value)}
        close={() => setEditing(null)}
      />
    );
  const activate = (item: MenuItem) => {
    if (item.disabled || !item.element.isConnected) return;
    if (item.kind === "text" || item.kind === "select") {
      setEditing(item);
      return;
    }
    const click = () => {
      if (item.element.isConnected) item.element.click();
    };
    if (item.browserOnly && session) {
      // OS pickers and browser-only previews cannot be drawn into an XR layer.
      // End XR before opening them, while this user activation is still live.
      void session
        .end()
        .then(click)
        .catch((error) => setNotice(error.message));
      return;
    }
    try {
      click();
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Unable to open this control.",
      );
    }
  };
  return (
    <Container flexDirection="column" gap={7}>
      {!section && !searchingAll && quick.length > 0 && (
        <Container flexDirection="row" gap={5}>
          {quick.map(entry => <MenuButton key={entry.id} label={entry.label.replace('Controls · ', '')}
            active onPress={() => changeSection(entry.id)} />)}
        </Container>
      )}
      <Container flexDirection="row" gap={6}>
        {(section || searchingAll) && <MenuButton label="< All menus" onPress={() => changeSection(null)} />}
        <MenuButton label={query ? `Find: ${query.slice(0,24)} (${count})` : section ? "Find in menu" : "Search all controls and presets"}
          onPress={() => setSearching(true)} />
        {!!query && <MenuButton label="Clear" onPress={() => { setQuery(""); setPage(0); }} />}
      </Container>
      {section && <Text fontSize={14} color="#99f5e3">{menuLabel(section.label)}</Text>}
      {!count && (section || searchingAll) && <Text fontSize={13} color="#bcc5e5">No matches. Try a shorter name.</Text>}
      {!section && !searchingAll
        ? otherMenus
            .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
            .map((entry) => (
              <MenuButton
                key={entry.id}
                label={entry.label.replace('Controls · ', '')}
                onPress={() => changeSection(entry.id)}
              />
            ))
        : items
            .slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
            .map((item) => {
              if (item.kind === "number")
                return (
                  <Container key={item.id} flexDirection="column" gap={3}>
                    <Text
                      fontSize={11}
                      color="#bbc4e4"
                    >{menuLabel(`${item.label} · ${item.value}`)}</Text>
                    <Container flexDirection="row" gap={6}>
                      {(item.max - item.min) / item.step >= 40 && <MenuButton
                        label="-10 steps" disabled={item.disabled || +item.value <= item.min}
                        onPress={() => stepMenuValue(item, -10)} />}
                      <MenuButton
                        label="−"
                        disabled={item.disabled || +item.value <= item.min}
                        onPress={() => stepMenuValue(item, -1)}
                      />
                      <MenuButton
                        label={`${item.value}  EDIT`}
                        disabled={item.disabled}
                        onPress={() => setEditing({ ...item, kind: "text" })}
                      />
                      <MenuButton
                        label="+"
                        disabled={item.disabled || +item.value >= item.max}
                        onPress={() => stepMenuValue(item, 1)}
                      />
                      {(item.max - item.min) / item.step >= 40 && <MenuButton
                        label="+10 steps" disabled={item.disabled || +item.value >= item.max}
                        onPress={() => stepMenuValue(item, 10)} />}
                    </Container>
                  </Container>
                );
              if (item.kind === "audio") {
                const audio = item.element as HTMLMediaElement;
                return (
                  <Container key={item.id} flexDirection="column" gap={5}>
                    <Text fontSize={12} color="#bbc4e4">
                      {menuLabel(item.value)}
                    </Text>
                    <Container flexDirection="row" gap={5}>
                      <MenuButton
                        label="−10s"
                        onPress={() => {
                          audio.currentTime = Math.max(
                            0,
                            audio.currentTime - 10,
                          );
                        }}
                      />
                      <MenuButton
                        label={audio.paused ? "Play" : "Pause"}
                        onPress={() => {
                          if (audio.paused)
                            void audio
                              .play()
                              .catch((error) => setNotice(error.message));
                          else audio.pause();
                        }}
                      />
                      <MenuButton
                        label="+10s"
                        onPress={() => {
                          if (Number.isFinite(audio.duration))
                            audio.currentTime = Math.min(
                              audio.duration,
                              audio.currentTime + 10,
                            );
                        }}
                      />
                    </Container>
                    <Container flexDirection="row" gap={5}>
                      <MenuButton
                        label="Volume −"
                        onPress={() => {
                          audio.volume = Math.max(0, audio.volume - 0.1);
                        }}
                      />
                      <MenuButton
                        label={audio.muted ? "Unmute" : "Mute"}
                        onPress={() => {
                          audio.muted = !audio.muted;
                        }}
                      />
                      <MenuButton
                        label="Volume +"
                        onPress={() => {
                          audio.volume = Math.min(1, audio.volume + 0.1);
                        }}
                      />
                    </Container>
                  </Container>
                );
              }
              const value =
                item.kind === "select"
                  ? item.options.find((option) => option.value === item.value)
                      ?.label
                  : item.kind === "text"
                    ? item.value.slice(0, 55)
                    : "";
              return (
                <MenuButton
                  key={item.id}
                  label={`${item.active ? "✓ " : ""}${item.label}${item.browserOnly ? " (browser)" : ""}${value ? ` · ${value}` : ""}`}
                  active={item.active}
                  disabled={item.disabled}
                  onPress={() => activate(item)}
                />
              );
            })}
      {items.some((item) => item.browserOnly) && (
        <Text fontSize={10} color="#99a3c5">
          Browser actions leave immersive mode. Enter VR again when finished.
        </Text>
      )}
      {count > PAGE_SIZE && <Pager page={safePage} count={count} setPage={setPage} />}
      {!!section?.messages.length && (
        <Container
          maxHeight={120}
          overflow="scroll"
          flexDirection="column"
          gap={5}
        >
          {section.messages.map((message, index) => (
            <Text key={index} fontSize={11} color="#fbbf24">
              {menuLabel(message)}
            </Text>
          ))}
        </Container>
      )}
      {notice && (
        <Text fontSize={11} color="#fbbf24">
          {menuLabel(notice)}
        </Text>
      )}
    </Container>
  );
}
