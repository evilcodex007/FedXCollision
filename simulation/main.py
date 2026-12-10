import os
import sys
import pygame

# Ensure project root is on sys.path whether run as `python simulation/main.py` or `python -m simulation.main`
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from simulation.core import (
    AGV as CoreAGV,
    COLS,
    ROWS,
    DEFAULT_SHELVES as shelves,
    DEFAULT_ROUTES as routes,
)

pygame.init()

# Window settings
CELL = 40
PANEL = 220

WIDTH = COLS * CELL + PANEL
HEIGHT = ROWS * CELL

screen = pygame.display.set_mode((WIDTH, HEIGHT))
pygame.display.set_caption("FedXCollision - AGV Warehouse Simulation")

clock = pygame.time.Clock()
font = pygame.font.SysFont("Arial", 18)
small_font = pygame.font.SysFont("Arial", 14)

# Colours
BG = (28, 32, 42)
GRID = (55, 62, 75)
WHITE = (240, 240, 240)
BLUE = (60, 160, 255)
GREEN = (60, 210, 130)
ORANGE = (255, 165, 60)
SHELF = (115, 90, 65)

class AGV(CoreAGV):
    def position(self):
        return super().position(CELL)

    def draw(self):
        x, y = self.position()

        pygame.draw.circle(screen, self.color, (x, y), 13)
        pygame.draw.circle(screen, WHITE, (x, y), 13, 2)

        label = small_font.render(self.name, True, WHITE)
        screen.blit(label, (x - 10, y - 30))


agvs = [
    AGV("A1", routes[0], BLUE, 2.0),
    AGV("A2", routes[1], GREEN, 1.5),
    AGV("A3", routes[2], ORANGE, 1.8)
]

def draw_warehouse():
    screen.fill(BG)

    # Grid
    for x in range(COLS + 1):
        pygame.draw.line(
            screen, GRID,
            (x * CELL, 0),
            (x * CELL, HEIGHT)
        )

    for y in range(ROWS + 1):
        pygame.draw.line(
            screen, GRID,
            (0, y * CELL),
            (COLS * CELL, y * CELL)
        )

    # Shelves
    for x, y in shelves:
        rect = pygame.Rect(
            x * CELL + 2, y * CELL + 2,
            CELL - 4, CELL - 4
        )
        pygame.draw.rect(screen, SHELF, rect, border_radius=5)

    # Routes
    for agv in agvs:
        points = [
            (x * CELL + CELL // 2, y * CELL + CELL // 2)
            for x, y in agv.route
        ]
        pygame.draw.lines(screen, agv.color, False, points, 2)

    # AGVs
    for agv in agvs:
        agv.draw()

    # Information panel
    panel_x = COLS * CELL
    pygame.draw.rect(
        screen, (38, 44, 57),
        (panel_x, 0, PANEL, HEIGHT)
    )

    title = font.render("FedXCollision", True, WHITE)
    screen.blit(title, (panel_x + 15, 25))

    screen.blit(
        small_font.render("Warehouse Simulation", True, WHITE),
        (panel_x + 15, 55)
    )

    screen.blit(
        font.render("Active AGVs: 3", True, GREEN),
        (panel_x + 15, 110)
    )

    for i, agv in enumerate(agvs):
        pygame.draw.circle(
            screen, agv.color,
            (panel_x + 25, 165 + i * 45), 7
        )
        screen.blit(
            font.render(agv.name, True, WHITE),
            (panel_x + 45, 155 + i * 45)
        )

    screen.blit(
        small_font.render("ESC - Exit", True, WHITE),
        (panel_x + 15, HEIGHT - 35)
    )


# Main loop
running = True

while running:
    dt = clock.tick(60) / 1000

    for event in pygame.event.get():
        if event.type == pygame.QUIT:
            running = False

        if event.type == pygame.KEYDOWN:
            if event.key == pygame.K_ESCAPE:
                running = False

    for agv in agvs:
        agv.update(dt)

    draw_warehouse()
    pygame.display.flip()

pygame.quit()
