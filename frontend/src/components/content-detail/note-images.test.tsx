import { fireEvent, render, screen } from "@testing-library/react";
import type { NoteImage } from "@/lib/content-detail";
import { NoteImages, PlacedImage } from "./note-images";

const IMAGES: NoteImage[] = [
  { id: "a", url: "https://storage.example/a.png", contentType: "image/png" },
  { id: "b", url: "https://storage.example/b.png", contentType: "image/png" },
];

describe("NoteImages on its own", () => {
  // Outside a note's shared viewer the thumbnails bring an overlay of their own.
  it("opens a thumbnail in its own overlay", () => {
    render(<NoteImages images={IMAGES} />);

    fireEvent.click(screen.getByRole("button", { name: "Buka gambar 2" }));

    expect(screen.getByRole("dialog", { name: "Gambar 2 dari 2" })).toBeInTheDocument();
  });
});

describe("PlacedImage outside a viewer", () => {
  it("draws nothing, since there is no note to find the image in", () => {
    const { container } = render(<PlacedImage imageId="a" />);

    expect(container).toBeEmptyDOMElement();
  });
});
