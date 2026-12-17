// macOS offline rasterizer. Read RGB24 from ffmpeg, emit the same top-down
// RISO_BAKE grey bytes as the still writer. No video compression or browser
// colour conversion between the page shader and the stationary-block test.
#define GL_SILENCE_DEPRECATION
#include <OpenGL/OpenGL.h>
#include <OpenGL/gl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(int argc, char **argv) {
    if (argc != 6) return 1;
    int w = atoi(argv[1]), h = atoi(argv[2]), frames = atoi(argv[3]);
    if (w < 1 || h < 1 || w > 8192 || h > 8192 || frames < 1) return 1;
    FILE *file = fopen(argv[4], "rb");
    char shader[65536] = {0};
    if (!file || !fread(shader, 1, sizeof(shader)-1, file) || !feof(file)) return 1;
    fclose(file);
    CGLPixelFormatAttribute attrs[] = { kCGLPFAAccelerated, 0 };
    CGLPixelFormatObj fmt;
    CGLContextObj context;
    GLint n;
    if (CGLChoosePixelFormat(attrs, &fmt, &n) || !n ||
        CGLCreateContext(fmt, NULL, &context) || CGLSetCurrentContext(context)) return 1;
    CGLReleasePixelFormat(fmt);
    const GLchar *src = shader;
    GLuint program = glCreateProgram(), stage = glCreateShader(GL_FRAGMENT_SHADER);
    glShaderSource(stage, 1, &src, NULL);
    glCompileShader(stage);
    glAttachShader(program, stage);
    glLinkProgram(program);
    glGetProgramiv(program, GL_LINK_STATUS, &n);
    if (!n) {
        glGetShaderInfoLog(stage, sizeof(shader), NULL, shader);
        fprintf(stderr, "Shader error: %s\n", shader);
        return 1;
    }
    glUseProgram(program);
    glUniform4f(glGetUniformLocation(program,"uSource"), 0, 0, w, h);
    glUniform4f(glGetUniformLocation(program,"uBox"), 0, 0, w, h);
    glUniform2f(glGetUniformLocation(program,"uOutput"), 0, h);
    glUniform1f(glGetUniformLocation(program,"uSeed"), atof(argv[5]));
    glDisable(GL_DITHER);
    glViewport(0, 0, w, h);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    GLuint target, output, input;
    glGenFramebuffersEXT(1, &target);
    glBindFramebufferEXT(GL_FRAMEBUFFER_EXT, target);
    glGenTextures(1, &output);
    glBindTexture(GL_TEXTURE_2D, output);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    glFramebufferTexture2DEXT(GL_FRAMEBUFFER_EXT, GL_COLOR_ATTACHMENT0_EXT, GL_TEXTURE_2D, output, 0);
    if (glCheckFramebufferStatusEXT(GL_FRAMEBUFFER_EXT) != GL_FRAMEBUFFER_COMPLETE_EXT) return 1;
    glGenTextures(1, &input);
    glBindTexture(GL_TEXTURE_2D, input);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGB8, w, h, 0, GL_RGB, GL_UNSIGNED_BYTE, NULL);
    size_t size = (size_t)w*h;
    unsigned char *rgb = malloc(size*3), *ink = malloc(size);
    if (!rgb || !ink) return 1;
    for (int i = 0; i < frames; i++) {
        if (fread(rgb, 1, size*3, stdin) != size*3) return 1;
        glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, w, h, GL_RGB, GL_UNSIGNED_BYTE, rgb);
        glRectf(-1, -1, 1, 1);
        glReadPixels(0, 0, w, h, GL_RED, GL_UNSIGNED_BYTE, ink);
        if (glGetError()) return 1;
        for (int y = 0; y < h; y++) memcpy(rgb + y*w, ink + (h-1-y)*w, w);
        if (fwrite(rgb, 1, size, stdout) != size) return 1;
    }
    return fflush(stdout) != 0;
}
