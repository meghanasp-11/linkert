package com.linkret.controller;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/**
 * Serves LinkRet's standalone pages through explicit Java routes so the PWA
 * works at /save and /library without relying on host rewrite rules.
 */
@Controller
public class PageController {

    @GetMapping({"/save", "/save/"})
    public String savePage() {
        return "forward:/save.html";
    }

    @GetMapping({"/library", "/library/"})
    public String libraryPage() {
        return "forward:/library.html";
    }
}
