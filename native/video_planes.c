// Browser JPEG -> full-range BT.601 I420 for mgu-render. No RGBA conversion.
// The caller owns the output buffer. Never expose the shared file to libjpeg.
#define NAPI_VERSION 3
#include <node_api.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <setjmp.h>
#include <jpeglib.h>

struct state {
    struct jpeg_decompress_struct jpeg;
    struct jpeg_error_mgr error;
    jmp_buf jump;
    int created;
};

static void fail(j_common_ptr c) {
    struct state *s = (struct state *)c->client_data;
    longjmp(s->jump, 1);
}
static void quiet(j_common_ptr c) { (void)c; }

// Return packed dimensions, or zero to request normal browser rendering.
static int unpack(struct state *s, unsigned char *src, size_t len,
                  unsigned char *dst, size_t capacity) {
    struct jpeg_decompress_struct *d = &s->jpeg;
    d->err = jpeg_std_error(&s->error);
    d->err->error_exit = fail;
    d->err->output_message = quiet;
    d->client_data = s;
    if (setjmp(s->jump)) return 0;
    jpeg_create_decompress(d);
    s->created = 1;
    jpeg_mem_src(d, src, len);
    jpeg_read_header(d, TRUE);
    if (d->image_width > 1280 || d->image_height > 720 || d->progressive_mode ||
        d->jpeg_color_space != JCS_YCbCr || d->num_components != 3) return 0;
    unsigned w = d->image_width & ~1u, h = d->image_height & ~1u;
    if (w < 16 || h < 16 || capacity < w*h*3/2) return 0;
    // Accept ordinary 4:2:0. Unusual sampling goes to the existing decoder.
    for (int i = 0; i < 3; i++) {
        const jpeg_component_info *p = &d->comp_info[i];
        if (p->h_samp_factor != (i ? 1 : 2) || p->v_samp_factor != (i ? 1 : 2)) return 0;
    }
    d->raw_data_out = TRUE;
    d->dct_method = JDCT_IFAST;
    jpeg_start_decompress(d);
    JSAMPROW rows[3][16];
    JSAMPARRAY planes[] = {rows[0],rows[1],rows[2]};
    unsigned char *base[] = {dst, dst+w*h, dst+w*h+w*h/4};
    // libjpeg writes whole DCT blocks, even on partial right/bottom edges.
    JSAMPARRAY scratch[3];
    for (int i = 0; i < 3; i++)
        scratch[i] = d->mem->alloc_sarray((j_common_ptr)d, JPOOL_IMAGE,
            d->comp_info[i].width_in_blocks * DCTSIZE, i ? 8 : 16);
    for (unsigned y = 0; y < d->image_height; y += 16) {
        for (int i = 0; i < 3; i++) {
            unsigned width = i ? w/2 : w, first = i ? y/2 : y;
            for (unsigned r = 0; r < (i ? 8u : 16u); r++)
                rows[i][r] = width == d->comp_info[i].width_in_blocks * DCTSIZE &&
                    first+r < (i ? h/2 : h) ? base[i] + (first+r)*width : scratch[i][r];
        }
        if (jpeg_read_raw_data(d, planes, 16) != 16) return 0;
        for (int i = 0; i < 3; i++) {
            unsigned width = i ? w/2 : w, first = i ? y/2 : y;
            if (width == d->comp_info[i].width_in_blocks * DCTSIZE) continue;
            for (unsigned r = 0; r < (i ? 8u : 16u) && first+r < (i ? h/2 : h); r++)
                memcpy(base[i] + (first+r)*width, scratch[i][r], width);
        }
    }
    return jpeg_finish_decompress(d) && !s->error.num_warnings ? (int)((w<<16)|h) : 0;
}

static napi_value decode(napi_env env, napi_callback_info info) {
    size_t n = 2, len, capacity;
    napi_value args[2], result;
    void *src, *dst;
    bool input = false, output = false;
    int shape = 0;
    if (napi_get_cb_info(env,info,&n,args,NULL,NULL) == napi_ok && n == 2 &&
        napi_is_buffer(env,args[0],&input) == napi_ok && input &&
        napi_is_buffer(env,args[1],&output) == napi_ok && output &&
        napi_get_buffer_info(env,args[0],&src,&len) == napi_ok && len >= 4 && len <= 2097152 &&
        napi_get_buffer_info(env,args[1],&dst,&capacity) == napi_ok) {
        struct state s = {0};
        shape = unpack(&s, src, len, dst, capacity);
        if (s.created) jpeg_destroy_decompress(&s.jpeg);
    }
    napi_create_int32(env,shape,&result);
    return result;
}
static napi_value init(napi_env env, napi_value exports) {
    napi_value fn;
    napi_create_function(env,"decode",NAPI_AUTO_LENGTH,decode,NULL,&fn);
    napi_set_named_property(env,exports,"decode",fn);
    return exports;
}
// Node 8 needs constructor registration, also accepted by newer Node versions.
static napi_module registration={1,0,__FILE__,init,"video_planes",NULL,{NULL}};
__attribute__((constructor)) static void register_planes(void){napi_module_register(&registration);}
