import { Radio } from '@base-ui/react/radio';
import { RadioGroup } from '@base-ui/react/radio-group';
import { Shuffle } from 'lucide-react';
import { useRef } from 'react';
import { artworkChoices, type Artwork } from '@shared/artwork';
import { Button } from '../ui/Button';
import { Ambient } from '../workspace/Ambient';
import { Row, Segmented } from './controls';
import styles from './ArtworkSettings.module.css';

const named = <Value extends string>(values: readonly Value[]) =>
  values.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }));

const forms = named(artworkChoices.form);
const colours = named(['quiet', 'tasks', 'vivid'] as const);
const textures = named(['fine', 'dots', 'bold', 'smooth'] as const);
const depths = named(['off', 'subtle', 'deep'] as const);

/** Another form every time. How it moves is a comfort, so it stays. */
function surprise({ form, depth }: Artwork): Artwork {
  const any = <Value,>(values: readonly Value[]) =>
    values[Math.floor(Math.random() * values.length)] as Value;
  return {
    form: any(artworkChoices.form.filter((other) => other !== 'off' && other !== form)),
    colour: any(['tasks', 'vivid']),
    texture: any(artworkChoices.texture),
    depth,
  };
}

export function ArtworkSettings({
  artwork,
  onChange,
}: {
  artwork: Artwork;
  onChange: (artwork: Artwork) => void;
}) {
  const composer = useRef<HTMLDivElement>(null);

  return (
    <>
      <div className={styles.preview} data-artwork-preview>
        <Ambient artwork={artwork} project="disnodo" openTasks={4} around={composer} preview />
        <div className={styles.composer} ref={composer} aria-hidden>
          <div className={styles.heading} />
          <div className={styles.input}>
            <span />
            <span />
          </div>
        </div>
        <Button
          className={styles.surprise}
          onClick={() => {
            onChange(surprise(artwork));
          }}
        >
          <Shuffle aria-hidden />
          Surprise me
        </Button>
      </div>
      <RadioGroup
        className={styles.forms}
        aria-label="Threads"
        value={artwork.form}
        onValueChange={(form) => {
          onChange({ ...artwork, form });
        }}
      >
        {forms.map(({ value, label }) => (
          <Radio.Root
            key={value}
            render={<button />}
            nativeButton
            value={value}
            className={styles.form}
          >
            <FormPicture artwork={{ ...artwork, form: value }} />
            {label}
          </Radio.Root>
        ))}
      </RadioGroup>
      {artwork.form !== 'off' && (
        <>
          <Row label="Colour" hint="Each bright thread is an open task.">
            <Segmented
              label="Colour"
              options={colours}
              value={artwork.colour}
              onChange={(colour) => {
                onChange({ ...artwork, colour });
              }}
            />
          </Row>
          <Row label="Texture">
            <Segmented
              label="Texture"
              options={textures}
              value={artwork.texture}
              onChange={(texture) => {
                onChange({ ...artwork, texture });
              }}
            />
          </Row>
          <Row label="Follows the pointer">
            <Segmented
              label="Follows the pointer"
              options={depths}
              value={artwork.depth}
              onChange={(depth) => {
                onChange({ ...artwork, depth });
              }}
            />
          </Row>
        </>
      )}
    </>
  );
}

function FormPicture({ artwork }: { artwork: Artwork }) {
  const top = useRef<HTMLSpanElement>(null);
  const texture = artwork.texture === 'smooth' ? 'smooth' : 'fine';
  return (
    <span className={styles.picture} aria-hidden>
      <span className={styles.top} ref={top} />
      <Ambient
        artwork={{ ...artwork, texture }}
        project="disnodo"
        openTasks={2}
        around={top}
        preview
      />
    </span>
  );
}
