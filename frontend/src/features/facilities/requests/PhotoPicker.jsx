// Choosing a photo for a request (slice 32, E2a): JPEG, PNG or WebP up to 2 MB, recognised by its first bytes (the same shared rule the server applies; the
// server checks again and strips the metadata), with a preview and the warning not to photograph patients. The preview is an object URL made here and revoked
// when the photo changes or the screen closes. onChange(file | null).
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { PHOTO_MAX_BYTES, photoProblem } from "@his/shared/facilities-rules";

/** The first bytes of a file (all of them for a small one) as a Uint8Array. */
export function readBytes(file) {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

export const PHOTO_WARNING = "Do not photograph patients.";
const PROBLEM_TEXT = {
  TOO_LARGE: "The photo is over 2 MB. Take it again at a lower size.",
  NOT_IMAGE: "This is not a JPEG, PNG or WebP photo, or the file is damaged. Choose another photo.",
};

export function PhotoPicker({ file, onChange, disabled = false, label = "Photo (optional)" }) {
  const input = useRef(null);
  const [problem, setProblem] = useState(null);
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function choose(e) {
    const chosen = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!chosen) return;
    setProblem(null);
    if (chosen.size > PHOTO_MAX_BYTES) {
      setProblem(PROBLEM_TEXT.TOO_LARGE);
      return;
    }
    try {
      const bad = photoProblem(await readBytes(chosen));
      if (bad) {
        setProblem(PROBLEM_TEXT[bad]);
        return;
      }
    } catch {
      setProblem(PROBLEM_TEXT.NOT_IMAGE);
      return;
    }
    onChange(chosen);
  }

  return (
    <Stack gap={6}>
      <Text size="sm" fw={500}>
        {label}
      </Text>
      <Alert color="yellow" variant="light" py={6} role="note">
        {PHOTO_WARNING} Photograph only the fault.
      </Alert>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a photo" onChange={choose} disabled={disabled} hidden />
      <Group gap="xs">
        <Button variant="default" size="xs" onClick={() => input.current?.click()} disabled={disabled}>
          {file ? "Choose another photo" : "Choose a photo"}
        </Button>
        {file && (
          <Button variant="subtle" color="gray" size="xs" onClick={() => onChange(null)} disabled={disabled}>
            Remove the photo
          </Button>
        )}
      </Group>
      {problem && (
        <Text size="sm" c="red" role="alert">
          {problem}
        </Text>
      )}
      {preview && <img src={preview} alt="Preview of the photo" style={{ maxWidth: 240, maxHeight: 240, objectFit: "contain" }} />}
    </Stack>
  );
}
