/* decode.c: libjpeg-turbo's decoder for the DigiLight API Worker (docs/phase-8.md section 5).
 * A JPEG straight to RGBA at 1/1, 1/2, 1/4 or 1/8 size, so a large photo is never held whole.
 * An error calls the host's dl_fail, which throws: the instance is used for one photo only. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "jpeglib.h"

__attribute__((import_module("env"), import_name("dl_fail"))) void dl_fail(const char *msg);

static void fail(j_common_ptr cinfo) {
  char msg[JMSG_LENGTH_MAX];
  (*cinfo->err->format_message)(cinfo, msg);
  dl_fail(msg);
}
static int warnings;
static void quiet(j_common_ptr cinfo, int level) { if (level < 0) warnings++; (void)cinfo; }

/* out[0..6]: width, height, components, colour space (JCS_*), progressive, warnings, pixels. */
static uint32_t out[8];
uint32_t *dl_out(void) { return out; }
void *dl_alloc(size_t n) { return malloc(n); }
void dl_release(void *p) { free(p); }

/* Reads the header only (denom 0), or decodes at 1/denom to RGBA. */
int dl_decode(const uint8_t *src, size_t len, int denom) {
  struct jpeg_decompress_struct c;
  struct jpeg_error_mgr err;
  c.err = jpeg_std_error(&err);
  err.error_exit = fail;
  err.emit_message = quiet;
  warnings = 0;
  jpeg_create_decompress(&c);
  jpeg_mem_src(&c, src, (unsigned long)len);
  jpeg_read_header(&c, TRUE);
  out[0] = c.image_width; out[1] = c.image_height; out[2] = c.num_components;
  out[3] = c.jpeg_color_space; out[4] = c.progressive_mode; out[6] = 0;
  if (denom == 0) { jpeg_destroy_decompress(&c); return 1; }
  if (c.jpeg_color_space == JCS_CMYK || c.jpeg_color_space == JCS_YCCK) {
    jpeg_destroy_decompress(&c); dl_fail("a CMYK JPEG: save it as an RGB JPEG or PNG first"); return 0;
  }
  c.out_color_space = JCS_EXT_RGBA;
  c.scale_num = 1; c.scale_denom = (unsigned)denom;
  jpeg_start_decompress(&c);
  size_t stride = (size_t)c.output_width * 4;
  uint8_t *px = malloc(stride * c.output_height);
  if (!px) { dl_fail("out of memory for the decoded photo"); return 0; }
  while (c.output_scanline < c.output_height) {
    JSAMPROW row = px + stride * c.output_scanline;
    jpeg_read_scanlines(&c, &row, 1);
  }
  jpeg_finish_decompress(&c);
  out[0] = c.output_width; out[1] = c.output_height; out[5] = warnings; out[6] = (uint32_t)(uintptr_t)px;
  jpeg_destroy_decompress(&c);
  return 1;
}
