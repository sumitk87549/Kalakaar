import { getTranslations } from "next-intl/server";
import type { ProjectGalleryItem } from "@/content/projects";
import type { ViewerItem } from "@/components/image-viewer/image-viewer-dialog";
import { ZoomableFigure } from "@/components/image-viewer/zoomable-figure";
import { Container } from "@/components/ui/container";
import { SectionHeading } from "@/components/ui/section-heading";
import { MediaFigure } from "@/components/media-figure";

/**
 * Approximate rendered width (vw) of a gallery cell at `lg`, derived
 * from its `lg:col-span-N` class. The container is ~92vw of the
 * viewport; gaps shave a few percent, so values err slightly wide —
 * better a marginally larger candidate than a soft image.
 */
function itemSizes(span: string, masonry = false): string {
  if (masonry) {
    return "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw";
  }
  const match = /lg:col-span-(\d+)/.exec(span);
  const vw = match
    ? Math.max(22, Math.round((Number(match[1]) / 12) * 92))
    : 46;
  return `(max-width: 640px) 100vw, (max-width: 1024px) 50vw, ${vw}vw`;
}

/**
 * Width constraint for portrait documentation photos so they read as
 * intentional plates instead of dominating the page as extreme
 * vertical strips. Nothing is cropped — the frame always matches the
 * source's natural aspect ratio.
 *
 * In the grid layout a single rule applies at every breakpoint. In the
 * masonry layout the column is narrower, so extreme portraits
 * (aspect < 0.6, e.g. the near-1:2 site-03 frame) are constrained
 * harder to keep the column rhythm balanced.
 */
function portraitClass(aspect: number, masonry: boolean): string {
  if (!masonry) return "mx-auto w-[80%] sm:w-[72%] lg:w-3/4";
  if (aspect < 0.6) return "mx-auto w-[58%] sm:w-[52%] lg:w-1/2";
  return "mx-auto w-[78%] sm:w-[68%] lg:w-2/3";
}

/**
 * Asymmetric editorial gallery used for the Exterior, Interior and Site
 * sections of a project page. Layout classes come from the content
 * layer; only sections with real assets are rendered. Every image opts
 * into the shared image viewer, grouped per section.
 */
export async function ProjectGallery({
  eyebrow,
  title,
  description,
  items,
  dark = false,
  layout = "grid",
}: {
  eyebrow: string;
  title: string;
  description?: string;
  items: ProjectGalleryItem[];
  dark?: boolean;
  /**
   * "masonry" flows images into balanced CSS columns so mixed portrait
   * and landscape photos never leave dead space under shorter neighbours.
   */
  layout?: "grid" | "masonry";
}) {
  const tMedia = await getTranslations("home.media");
  const masonry = layout === "masonry";

  const viewerItems: ViewerItem[] = items.map((item) => ({
    src: item.media.src,
    alt: tMedia(item.media.altKey),
    aspect: item.media.aspect,
  }));

  return (
    <section
      aria-label={title}
      className={dark ? "bg-inverse-surface py-16 text-inverse-foreground md:py-20" : "section-backdrop-scrim py-16 md:py-20"}
    >
      <Container>
        <div className="mb-10 md:mb-12">
          <SectionHeading
            eyebrow={eyebrow}
            title={<span>{title}</span>}
            description={description}
            dark={dark}
          />
        </div>
        <ul
          className={
            masonry
              ? "columns-1 gap-5 sm:columns-2 sm:gap-6 lg:columns-3 lg:gap-6"
              : "grid grid-cols-1 gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-12 lg:gap-6"
          }
        >
          {items.map((item, i) => {
            const portrait = item.media.aspect < 0.85;
            return (
              <li
                key={item.media.src}
                data-reveal
                data-reveal-delay={String((i % 4) + 1)}
                className={
                  masonry
                    ? "mb-5 break-inside-avoid sm:mb-6"
                    : `${item.span} ${item.offset ?? ""}`
                }
              >
                <ZoomableFigure items={viewerItems} index={i}>
                  <MediaFigure
                    media={item.media}
                    alt={tMedia(item.media.altKey)}
                    sizes={itemSizes(item.span, masonry)}
                    imgClassName="w-full"
                    fit="natural"
                    dark={dark}
                    imageReveal={i === 0}
                    className={
                      portrait ? portraitClass(item.media.aspect, masonry) : undefined
                    }
                  />
                </ZoomableFigure>
              </li>
            );
          })}
        </ul>
      </Container>
    </section>
  );
}
